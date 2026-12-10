'use client';

import { A, usePrefs, useRoute } from '../app';
import { Empty } from '../ui';
import { HomeScreen } from './home';
import { ImprovementDetailScreen, ImprovementNewScreen, ImprovementsScreen } from './improvements';
import { InspectionScreen } from './inspection';
import { NewIssueFromInventoryScreen } from './integration';
import { MapScreen, QrResolveScreen, ZoneScreen } from './map';
import { NotificationsScreen, SignageScreen } from './misc';
import { RecordsScreen } from './records';
import { ReportsScreen } from './reports';
import { ScheduleScreen } from './schedule';
import { SettingsScreen } from './settings';
import { TasksScreen } from './tasks';
import { TemplateScreen } from './templates';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function NotFound() {
  const { t } = usePrefs();
  return <Empty title={t('ページが見つかりません', 'Page not found')} action={<A to="/" className="btn btn-sm">{t('ホームへ', 'Go home')}</A>} />;
}

/**
 * Client-side screen switch shared by /app (server API) and /demo (in-browser data).
 * Because both shells render exactly this component, a screen added here exists in the demo by construction.
 * The route list is mirrored in docs/design/screens.md and checked by tests/unit/guards.test.ts.
 */
export function Screens() {
  const { segments: s } = useRoute();
  const [a = '', b = '', c = ''] = s;
  switch (a) {
    case '':
      return <HomeScreen />;
    case 'tasks':
      return <TasksScreen />;
    case 'inspections':
      return UUID.test(b) ? <InspectionScreen id={b} /> : <NotFound />;
    case 'templates':
      return b === 'new' || UUID.test(b) ? <TemplateScreen key={b} id={b} /> : <NotFound />;
    case 'improvements':
      if (b === '') return <ImprovementsScreen />;
      if (b === 'new') return <ImprovementNewScreen />;
      return UUID.test(b) ? <ImprovementDetailScreen id={b} /> : <NotFound />;
    case 'map':
      return <MapScreen />;
    case 'zones':
      if (b === 'qr' && c) return <QrResolveScreen code={c} />;
      return UUID.test(b) ? <ZoneScreen key={b} id={b} /> : <NotFound />;
    case 'schedule':
      return <ScheduleScreen />;
    case 'records':
      return <RecordsScreen />;
    case 'reports':
      return <ReportsScreen />;
    case 'settings':
      return <SettingsScreen />;
    case 'notifications':
      return <NotificationsScreen />;
    case 'signage':
      return <SignageScreen />;
    case 'integrations':
      return b === 'inventory-hub' && c === 'new-issue' ? <NewIssueFromInventoryScreen /> : <NotFound />;
    default:
      return <NotFound />;
  }
}

/** First path segments handled above (kept as data for docs and the route test). */
export const ROUTES = ['', 'tasks', 'inspections', 'templates', 'improvements', 'map', 'zones', 'schedule', 'records', 'reports', 'settings', 'notifications', 'signage', 'integrations'] as const;
