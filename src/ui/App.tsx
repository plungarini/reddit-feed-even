import { AppShell, NavHeader, allIcons } from 'even-toolkit/web';
import { IcMenuHealt } from 'even-toolkit/web/icons/svg-icons';
import React from 'react';
import { Outlet, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { HomeView } from './views/HomeView';
import { useDebugMode } from './useDebugMode';
import { LogsView } from './views/LogsView';
import { SettingsView } from './views/SettingsView';
import { StatusView } from './views/StatusView';

type SvgIcon = React.FC<React.SVGProps<SVGSVGElement>>;

// Even Realities pixel-art icons via the allIcons registry (kebab-case keys)
const IcHome = allIcons['menu-home'] as SvgIcon;
const IcHomeActive = allIcons['menu-home-highlighted'] as SvgIcon;
const IcGear = allIcons['menu-gear'] as SvgIcon;
const IcGearActive = allIcons['menu-gear-highlighted'] as SvgIcon;
const IcChecklist = allIcons['edit-checklist'] as SvgIcon;
const IcStatus = allIcons['status-info'] as SvgIcon;

const PAGE_TITLES: Record<string, string> = {
	'/': 'Home',
	'/status': 'App Status',
	'/logs': 'Debug Logs',
	'/settings': 'Settings',
};

interface TabDef {
	id: string;
	label: string;
	Icon: SvgIcon;
	IconActive: SvgIcon;
}

const HOME_TAB: TabDef = { id: '/', label: 'Home', Icon: IcHome, IconActive: IcHomeActive };
const STATUS_TAB: TabDef = { id: '/status', label: 'Status', Icon: IcMenuHealt, IconActive: IcMenuHealt };
const LOGS_TAB: TabDef = { id: '/logs', label: 'Logs', Icon: IcChecklist, IconActive: IcChecklist };
const SETTINGS_TAB: TabDef = { id: '/settings', label: 'Settings', Icon: IcGear, IconActive: IcGearActive };

function BottomNav({ tabs, activeId, onNavigate }: { tabs: TabDef[]; activeId: string; onNavigate: (id: string) => void }) {
	return (
		<nav className="flex items-stretch border-t border-border bg-surface px-2 pt-1 pb-[max(env(safe-area-inset-bottom),0.5rem)]">
			{tabs.map((tab) => {
				const isActive = activeId === tab.id;
				const TabIcon = isActive ? tab.IconActive : tab.Icon;
				return (
					<button
						key={tab.id}
						type="button"
						onClick={() => onNavigate(tab.id)}
						className={[
							'flex-1 flex flex-col items-center justify-center gap-1 py-2 cursor-pointer transition-colors',
							isActive ? 'text-accent' : 'text-text-dim hover:text-text',
						].join(' ')}
					>
						<TabIcon width={35} height={35} />
					</button>
				);
			})}
		</nav>
	);
}

function Layout() {
	const location = useLocation();
	const navigate = useNavigate();
	const title = PAGE_TITLES[location.pathname] ?? 'Reddit G2';
	// The Logs tab is hidden unless debug logs are switched on in Settings (always on in dev builds).
	const debug = useDebugMode();
	const tabs = debug ? [HOME_TAB, STATUS_TAB, LOGS_TAB, SETTINGS_TAB] : [HOME_TAB, STATUS_TAB, SETTINGS_TAB];

	return (
		<AppShell
			header={<NavHeader title={title} />}
			footer={<BottomNav tabs={tabs} activeId={location.pathname} onNavigate={(id) => navigate(id, { replace: true })} />}
			className="max-w-md mx-auto"
		>
			<Outlet />
		</AppShell>
	);
}

export default function App() {
	return (
		<Routes>
			<Route element={<Layout />}>
				<Route index element={<HomeView />} />
				<Route path="status" element={<StatusView />} />
				<Route path="settings" element={<SettingsView />} />
				<Route path="logs" element={<LogsView />} />
			</Route>
		</Routes>
	);
}
