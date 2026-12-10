/**
 * The one way an authenticated photo leaves the server, for the stored image and for any image derived from it.
 *
 * `private, no-store`: a browser or a proxy must not keep a copy. Deleting a photo, or losing access to its zone,
 * therefore takes effect on the next request (404) instead of after a cache lifetime.
 * This only governs responses sent from now on. A copy that a browser stored earlier, under a different header,
 * is outside the server's reach and is not recalled by it.
 */
export const PHOTO_CACHE_CONTROL = 'private, no-store';

export function photoResponse(bytes: Uint8Array, mime: string, requestId: string): Response {
  return new Response(new Blob([new Uint8Array(bytes)], { type: mime }), {
    status: 200,
    headers: {
      'Content-Type': mime,
      'Content-Disposition': 'inline',
      'Cache-Control': PHOTO_CACHE_CONTROL,
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'X-Request-Id': requestId,
    },
  });
}
