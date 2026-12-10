"use client";

import { useEffect, useRef, useState } from "react";
import { useApp } from "@/client/app-context.tsx";
import { type CameraProblem, decodeImageFile, getDetector, openCamera } from "@/client/barcode.ts";
import { Icon } from "../icons.tsx";
import { Dialog, ErrorBox, Notice } from "../ui.tsx";

export function ScannerDialog({ onClose, onCode }: { onClose: () => void; onCode: (code: string) => void }) {
  const { t } = useApp();
  const videoRef = useRef<HTMLVideoElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<CameraProblem | null>(null);
  const [starting, setStarting] = useState(true);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const done = useRef(false);
  const onCodeRef = useRef(onCode);
  onCodeRef.current = onCode;

  useEffect(() => {
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setInterval> | null = null;
    let cancelled = false;
    // The dialog can close while the permission prompt or the decoder is still loading; a stream obtained after
    // that must be stopped here, because the cleanup below already ran with stream === null.
    const stopStream = () => {
      for (const track of stream?.getTracks() ?? []) track.stop();
    };
    (async () => {
      try {
        const detector = await getDetector();
        stream = await openCamera();
        const video = videoRef.current;
        if (cancelled || !video) {
          stopStream();
          return;
        }
        video.srcObject = stream;
        await video.play().catch(() => undefined);
        if (cancelled) {
          stopStream();
          return;
        }
        setStarting(false);
        let busy = false;
        timer = setInterval(async () => {
          if (busy || done.current || video.readyState < 2) return;
          busy = true;
          try {
            const found = await detector.detect(video);
            const value = found[0]?.rawValue?.trim();
            if (value && !done.current) {
              done.current = true;
              onCodeRef.current(value);
            }
          } catch {
            // A frame that cannot be analysed is simply skipped.
          } finally {
            busy = false;
          }
        }, 250);
      } catch (error) {
        if (cancelled) return;
        setStarting(false);
        setProblem((error as { problem?: CameraProblem }).problem ?? "failed");
      }
    })();
    return () => {
      cancelled = true;
      if (timer) clearInterval(timer);
      stopStream();
    };
  }, []);

  const onPhoto = async (file: File | undefined) => {
    if (!file) return;
    setPhotoError(null);
    setReading(true);
    try {
      const value = await decodeImageFile(file);
      if (value) {
        done.current = true;
        onCode(value.trim());
      } else {
        setPhotoError(t("scanner.notFound"));
      }
    } catch {
      setPhotoError(t("scanner.notFound"));
    } finally {
      setReading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  return (
    <Dialog
      open
      title={t("scanner.title")}
      onClose={onClose}
      closeLabel={t("common.close")}
      testId="scanner-dialog"
      footer={
        <>
          <button type="button" onClick={() => fileRef.current?.click()} disabled={reading}>
            <Icon name="image" />
            {t("scanner.fromPhoto")}
          </button>
          <button type="button" className="primary" onClick={onClose}>
            <Icon name="edit" />
            {t("scanner.manual")}
          </button>
        </>
      }
    >
      <div className="scanner">
        {problem ? (
          <div className="camera-placeholder" data-testid="camera-problem">
            <Notice icon="camera" kind="warn">
              {t(`scanner.${problem}`)}
            </Notice>
          </div>
        ) : (
          <>
            <video ref={videoRef} playsInline muted aria-label={t("scanner.aim")} />
            <p className="muted tiny" role="status">
              {starting ? t("scanner.starting") : t("scanner.aim")}
            </p>
          </>
        )}
        {reading && <p role="status">{t("scanner.reading")}</p>}
        {photoError && <ErrorBox text={photoError} />}
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          capture="environment"
          hidden
          data-testid="scanner-photo"
          onChange={(e) => void onPhoto(e.target.files?.[0])}
        />
      </div>
    </Dialog>
  );
}
