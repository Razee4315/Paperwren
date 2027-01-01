import {
	backend,
	noteDocumentKept,
	requestForManagedCopy,
	retainMemoryFiles,
} from "@/lib/backend";
import {
	type ClosedTab,
	asksReopen,
	takeClosed,
	withClosed,
} from "@/lib/closedTabs";
import { isDesktop, isMac, isTauri, sharesFrame } from "@/lib/env";
import { refusedNote } from "@/lib/errors";
import { toggleFullscreen, watchFullscreen } from "@/lib/fullscreen";
import { language, subscribe, t } from "@/lib/i18n";
import { isFullscreenKey } from "@/lib/keys";
import { backToCaller } from "@/lib/navigation";
import { holdOpen, onSaveRefused } from "@/lib/openFiles";
import { capturePositions } from "@/lib/positionCapture";
import { idForReopen, sameReopen } from "@/lib/recents";
import { chooseReopen, restartedAfterCrash } from "@/lib/reopenLast";
import { createCallerReturn } from "@/lib/returnToCaller";
import { NEW_WINDOW_KEYS, comboOf, matches, whoHas } from "@/lib/shortcuts";
import { COPY_EVENT, FIND_EVENT, SELECT_ALL_EVENT } from "@/lib/signals";
import {
	createStoredValue,
	flushAllStores,
	onStoreFailed,
} from "@/lib/storedValue";
import { moveTab } from "@/lib/tabOrder";
import type { OpenRequest, RecentEntry } from "@/lib/types";
import {
	canOpenWindows,
	isFirstWindow,
	newWindow,
	windowFileOf,
} from "@/lib/windows";
import type { Tab } from "@/screens/TabStrip";
import { Home } from "@/screens/home/Home";
import type { ToolId } from "@/screens/tools/ToolsScreen";
import {
	type Pane,
	SPLIT_ROOM,
	type SideBySide,
	SideBySideContext,
	clampRatio,
} from "@/screens/viewer/pane";
import {
	LeaveScope,
	askLeave,
	docScope,
	guardedScopes,
	onGuardsChange,
	screenScope,
	waitForLeavePrompt,
} from "@/state/leave";
import {
	NavigationProvider,
	useNavActions,
	useNavScreens,
} from "@/state/navigation";
import {
	RecentsProvider,
	useRecentsActions,
	useRecentsReady,
} from "@/state/recents";
import {
	SettingsProvider,
	useSettingsOf,
	useSettingsReady,
} from "@/state/settings";
import {
	DropHint,
	LeaveHost,
	LinkGuard,
	OpeningView,
	ScreenLoading,
	Sheet,
	SheetItem,
	ToastHost,
	WindowControls,
	modalOpen,
	ownsKeys,
	toast,
} from "@/ui";
import { ErrorBoundary } from "@/ui/ErrorBoundary";
import { watchModals } from "@/ui/Overlay";
import { Copy, Search, TextSelect } from "lucide-react";
import {
	type ComponentProps,
	Suspense,
	lazy,
	memo,
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";

// The viewer engines (pdf.js, docx-preview, the grid) are the bulk of
// the code; Home must not pay for them at cold start.
const ViewerScreen = lazy(() => import("@/screens/viewer/ViewerScreen"));
const loadSettings = () => import("@/screens/settings/Settings");
const LazySettings = lazy(() =>
	loadSettings().then((m) => ({ default: m.SettingsScreen })),
);
const SettingsScreen = () => (
	<Suspense fallback={null}>
		<LazySettings />
	</Suspense>
);
const loadTools = () => import("@/screens/tools/ToolsScreen");
const loadNotes = () => import("@/screens/notes/NotesScreen");
const ToolsScreen = lazy(() =>
	loadTools().then((m) => ({ default: m.ToolsScreen })),
);
const NotesScreen = lazy(() =>
	loadNotes().then((m) => ({ default: m.NotesScreen })),
);
// Shown once; never part of a regular launch's bundle.
const Onboarding = lazy(() => import("@/screens/onboarding/Onboarding"));
const TabStrip = lazy(() =>
	import("@/screens/TabStrip").then((m) => ({ default: m.TabStrip })),
);
const SplitDivider = lazy(() =>
	import("@/screens/viewer/SplitDivider").then((m) => ({
		default: m.SplitDivider,
	})),
);
const CrashDetails = lazy(() => import("@/screens/CrashDetails"));
const UpdateHost = lazy(() =>
	import("@/screens/Updates").then((m) => ({ default: m.UpdateHost })),
);

/** The reader and pdf.js, fetched and compiled once Home has settled,
 * so the first document opens without waiting for them (most are PDFs).
 * Never at cold start: Home is drawn first, then the browser is idle. */
const WARM_AFTER = 1500;
function warmReader(allowed: () => boolean) {
	if (!allowed()) return;
	void import("@/screens/viewer/ViewerScreen").catch(() => {});
	// The PDF reader is a chunk of its own, behind the screen above.
	void import("@/screens/viewer/PdfView").catch(() => {});
	void import("@/lib/pdfEngine")
		.then((m) => {
			if (allowed()) return m.loadEngine();
		})
		.catch(() => {});
	// Then Settings and Notes, at the next quiet moment: each is opened
	// from Home, and should come up as quickly as the reader does.
	idle(() => {
		if (!allowed()) return;
		void loadSettings().catch(() => {});
		void loadNotes().catch(() => {});
	});
}
const idle = (run: () => void) =>
	window.requestIdleCallback
		? window.requestIdleCallback(run, { timeout: 4000 })
		: window.setTimeout(run, 1);

/** A scan stopped before it was saved may be on the device (the flag is
 * lib/scan/keep's). */
const scanKept = () => {
	try {
		return localStorage.getItem("paperwren.scanKept") !== null;
	} catch {
		return false;
	}
};
/** Its hour is counted from the start, not from the next visit to the
 * scanner. */
const expireScans = () => {
	if (!scanKept()) return;
	idle(
		() =>
			void import("@/lib/scan/keep")
				.then((m) => m.expireScans())
				.catch(() => {}),
	);
};

const onboarded = createStoredValue<boolean>({
	key: "onboarded",
	initial: false,
	normalize: (value) => value === true,
});
/** Tabs kept drawn besides the one on show, so a switch back is
 * instant; older ones are read again when shown. */
const KEPT_TABS = 4;
const MB = 1024 * 1024;
/** And no more than about this much memory between them. */
const KEPT_BYTES = 200 * MB;
/** What a tab kept drawn is reckoned to hold: a viewer and its engine
 * (about 24 MB measured for a small PDF), and its file about twice
 * over (the bytes, and what the engine reads from them). A PDF behind
 * another lets go of its drawn pages, so they are not counted. */
const tabBytes = (tab: Tab) => 24 * MB + 2 * (tab.request.size || 0);
/** The tabs kept drawn, the latest shown first, until there are
 * KEPT_TABS of them or they would hold more than KEPT_BYTES: a few
 * large documents are not all held at once. The latest is always
 * kept. One left out opens again where it was left when shown. */
function keptTabs(tabs: Tab[], used: number[]): Set<number> {
	const kept = new Set<number>();
	let bytes = 0;
	for (let i = used.length - 1; i >= 0 && kept.size < KEPT_TABS; i--) {
		const tab = tabs.find((one) => one.key === used[i]);
		if (!tab) continue;
		bytes += tabBytes(tab);
		if (kept.size && bytes > KEPT_BYTES) break;
		kept.add(tab.key);
	}
	return kept;
}

interface Split {
	left: number;
	right: number;
	ratio: number;
}

function onRoomChange(then: () => void) {
	const query = window.matchMedia?.(SPLIT_ROOM);
	query?.addEventListener("change", then);
	return () => query?.removeEventListener("change", then);
}
const roomForTwo = () => !!window.matchMedia?.(SPLIT_ROOM).matches;
function onResize(then: () => void) {
	window.addEventListener("resize", then);
	return () => window.removeEventListener("resize", then);
}
/** A half narrower than this has no room for every button in its bar. */
const NARROW_HALF = 720;
/** What two documents side by side take from the window's width: where
 * the halves meet, and whether each is narrow. Read as one string, so a
 * resize that changes neither does not draw the window again (the raw
 * width would, at every step of a drag). */
function splitShape(ratio: number | null) {
	return () => {
		if (ratio === null) return "";
		const width = window.innerWidth;
		const at = clampRatio(ratio, width);
		const narrow = (share: number) => (width * share < NARROW_HALF ? "1" : "0");
		return `${at} ${narrow(at)}${narrow(1 - at)}`;
	};
}

/** What a document's screen asks of the window. The same functions at
 * every render, so the document is not drawn again for them. */
interface DocCalls {
	close: (key: number) => void;
	replace: (key: number, request: OpenRequest) => void;
	open: (request: OpenRequest) => void;
	tools: (tool: string | undefined, file: OpenRequest) => void;
	locate: (key: number, id: string) => void;
	focus: (key: number) => void;
}

/**
 * One document, drawn again only when what it is given changes, not at
 * every render of Root (a menu opening in another tab, a step of a
 * resize). The language and the keys are given too: what the document
 * shows of them is read while it is drawn, so a change of either must
 * still reach it.
 */
const DocView = memo(function DocView({
	docKey,
	request,
	active,
	tabbed,
	inStrip = false,
	visible,
	side,
	ratio,
	narrow,
	calls,
}: {
	docKey: number;
	request: OpenRequest;
	active: boolean;
	/** A desktop's tab, in a wrapper that can fill half the window. */
	tabbed: boolean;
	/** Whether the row of tabs is there, with this one's tab in it. */
	inStrip?: boolean;
	visible: boolean;
	side: Pane["side"];
	ratio: number;
	narrow: boolean;
	calls: DocCalls;
	lang: string;
	keys: unknown;
}) {
	const onClose = useCallback(() => calls.close(docKey), [calls, docKey]);
	const onReplace = useCallback(
		(next: OpenRequest) => calls.replace(docKey, next),
		[calls, docKey],
	);
	const onLocate = useCallback(
		() => calls.locate(docKey, request.id),
		[calls, docKey, request.id],
	);
	const pane = useMemo<Pane | undefined>(
		() =>
			tabbed
				? {
						docKey,
						inStrip,
						visible,
						side,
						ratio,
						narrow,
						onFocus: () => calls.focus(docKey),
					}
				: undefined,
		[tabbed, inStrip, visible, side, ratio, narrow, calls, docKey],
	);
	return (
		// What the document (and a tool opened over it) would lose is
		// asked about when it goes: a tab and its screen share the key.
		<LeaveScope.Provider value={docScope(docKey)}>
			<ViewerScreen
				request={request}
				active={active}
				pane={pane}
				onClose={onClose}
				onReplace={onReplace}
				onOpen={calls.open}
				onTools={calls.tools}
				onLocate={onLocate}
			/>
		</LeaveScope.Provider>
	);
});

/** Home, drawn again only when what it is given changes (see DocView). */
const KeptHome = memo(function KeptHome({
	lang: _lang,
	keys: _keys,
	...props
}: ComponentProps<typeof Home> & { lang: string; keys: unknown }) {
	return <Home {...props} />;
});

declare global {
	interface Window {
		__paperwrenFiles?: Array<{
			path: string;
			name: string;
			size: number;
			/** Another app opened it with Paperwren, which that start
			 * "started" or "woken" (index.html). */
			caller?: string | null;
			/** On Android, whether MainActivity took persistable read access
			 * to this content:// URI across restarts. */
			persisted?: boolean;
		}>;
	}
}

/** A file another app handed over that is not open yet: still being
 * copied in by MainActivity, or queued for the page. The last document
 * is then not reopened, to open over it a moment later. */
function arriving(): boolean {
	if ((window.__paperwrenFiles?.length ?? 0) > 0) return true;
	try {
		return !!window.__paperwrenAndroidExtras?.incoming?.();
	} catch {
		return false;
	}
}

function Root() {
	// Every screen is drawn from here, so a change of language redraws
	// them all.
	const lang = useSyncExternalStore(subscribe, language);
	// The screens, not the whole state: an overlay opening or closing (a
	// menu, a dialog) does not draw Root.
	const screens = useNavScreens();
	const { push, replace, back, close, closeViewer, reset, onLeave } =
		useNavActions();
	// The list itself is only read in handlers (list()): a change of it
	// does not draw Root.
	const {
		relocate,
		list: recentList,
		flushPositions,
		whenWritten,
	} = useRecentsActions();
	const recentsReady = useRecentsReady();
	const settings = useSettingsOf("reopenLast", "keepRecents", "shortcuts");
	const settingsReady = useSettingsReady();
	const nextKey = useRef(1);
	const picking = useRef(false);
	// null until storage answers; the welcome only shows on a first run.
	const [welcome, setWelcome] = useState<boolean | null>(null);
	useEffect(() => {
		void onboarded
			.load()
			.then(() =>
				setWelcome(
					(w) => w ?? (onboarded.ready.get() && !onboarded.value.get()),
				),
			);
	}, []);
	const welcoming = useRef(false);
	welcoming.current = welcome === true;
	const finishWelcome = useCallback(() => {
		setWelcome(false);
		if (!onboarded.value.get()) onboarded.edit(() => true);
	}, []);

	// --- a desktop's tabs: every document opened in the window, one on
	// show (or none, on Home). A phone stacks documents instead. ---
	const [tabs, setTabs] = useState<Tab[]>([]);
	const tabsRef = useRef(tabs);
	tabsRef.current = tabs;
	/** Tabs by when they were last on show, the latest last. */
	const used = useRef<number[]>([]);
	/** A change of tab is under way; anything else that takes the
	 * document away (Back) closes its tab. */
	const leaving = useRef(false);
	const top = screens[screens.length - 1];
	const current = top?.kind === "viewer" ? top.key : null;
	/** Two documents side by side (a desktop's wide window): the tabs in
	 * each half, and where the halves meet. The one on show (`current`)
	 * has the keyboard; the other is shown beside it. */
	const [split, setSplit] = useState<Split | null>(null);
	const splitRef = useRef(split);
	splitRef.current = split;
	/** A file being picked to open beside the document on show. */
	const besideOf = useRef<number | null>(null);
	const room = useSyncExternalStore(onRoomChange, roomForTwo);
	const shapeOf = useMemo(
		() => splitShape(split ? split.ratio : null),
		[split],
	);
	const [shownRatio, narrowHalves = ""] = useSyncExternalStore(
		onResize,
		shapeOf,
	).split(" ");
	/** Where the halves meet, kept so that each has room. */
	const ratio = split ? Number(shownRatio) : 0.5;

	const screensRef = useRef(screens);
	screensRef.current = screens;
	const shownKey = useRef<number | null>(current);
	shownKey.current = current;

	/** Non-viewer screens above Home (Tools, Notes, Settings) that reset()
	 * would unmount, so their leave guards must be asked first. */
	const nonViewerScopes = useCallback(() => {
		const scopes: string[] = [];
		screensRef.current.forEach((screen, i) => {
			if (i > 0 && screen.kind !== "viewer") {
				scopes.push(screenScope(screen, i));
			}
		});
		return scopes;
	}, []);

	const showNow = useCallback(
		(tab: Tab) => {
			used.current = [...used.current.filter((k) => k !== tab.key), tab.key];
			leaving.current = true;
			reset([{ kind: "viewer", request: tab.request, key: tab.key }]);
		},
		[reset],
	);
	/** A tab whose work would be lost asks first, on show. */
	const showScope = useCallback(
		(scope: string) => {
			const tab = tabsRef.current.find((one) => docScope(one.key) === scope);
			if (tab && tab.key !== shownKey.current) showNow(tab);
		},
		[showNow],
	);
	const show = useCallback(
		(tab: Tab) => {
			const scopes = nonViewerScopes();
			if (
				modalOpen() &&
				shownKey.current !== null &&
				shownKey.current !== tab.key
			) {
				scopes.push(docScope(shownKey.current));
			}
			if (scopes.length) askLeave(scopes, () => showNow(tab), showScope);
			else showNow(tab);
		},
		[nonViewerScopes, showNow, showScope],
	);
	/** Tabs closed here, for Reopen closed tab (lib/closedTabs). */
	const closedTabs = useRef<ClosedTab[]>([]);
	/** Take the tab of `key` away, asking nothing (see closeTab). */
	const dropTab = useCallback(
		(key: number, remember = true) => {
			const rest = tabsRef.current.filter((tab) => tab.key !== key);
			const at = tabsRef.current.findIndex((tab) => tab.key === key);
			if (at >= 0 && remember)
				closedTabs.current = withClosed(closedTabs.current, {
					request: tabsRef.current[at].request,
					at,
					seen: used.current.includes(key),
				});
			const pair = splitRef.current;
			if (pair && (pair.left === key || pair.right === key)) {
				// The other half takes the window, and is shown.
				setSplit(null);
				const other = rest.find(
					(tab) => tab.key === (pair.left === key ? pair.right : pair.left),
				);
				if (other)
					used.current = [
						...used.current.filter((k) => k !== other.key),
						other.key,
					];
			}
			setTabs(rest);
			tabsRef.current = rest;
			used.current = used.current.filter((k) => k !== key);
			const shown = screensRef.current.some(
				(screen) => screen.kind === "viewer" && screen.key === key,
			);
			if (!shown) return;
			// The one shown last before it takes its place, as a browser does.
			const next = [...used.current]
				.reverse()
				.map((k) => rest.find((tab) => tab.key === k))
				.find(Boolean);
			if (next) showNow(next);
			else {
				leaving.current = true;
				reset([]);
			}
		},
		[showNow, reset],
	);
	/** Close the tab of `key` (its X, Ctrl+W, the close arrow), once what
	 * it would lose has been asked about. */
	const closeTab = useCallback(
		(key: number, remember = true) => {
			const scopes = [docScope(key)];
			if (
				screensRef.current.some(
					(screen) => screen.kind === "viewer" && screen.key === key,
				)
			) {
				scopes.push(...nonViewerScopes());
			}
			askLeave(scopes, () => dropTab(key, remember), showScope);
		},
		[dropTab, nonViewerScopes, showScope],
	);
	const goHome = useCallback(() => {
		const scopes = nonViewerScopes();
		if (modalOpen() && shownKey.current !== null) {
			scopes.push(docScope(shownKey.current));
		}
		const leave = () => {
			leaving.current = true;
			reset([]);
		};
		if (scopes.length) askLeave(scopes, leave, showScope);
		else leave();
	}, [nonViewerScopes, reset, showScope]);
	/** Put the tab of `key` at index `to` in the row. */
	const moveTabTo = useCallback((key: number, to: number) => {
		const list = tabsRef.current;
		const next = moveTab(list, key, to);
		if (next === list) return;
		tabsRef.current = next;
		setTabs(next);
	}, []);
	/** Close every tab but `keep`'s (`which: "others"`), or every one
	 * after it in the row (`"after"`). The tab kept is shown. */
	const closeAround = useCallback(
		(keep: Tab, which: "others" | "after") => {
			const list = tabsRef.current;
			const at = list.findIndex((tab) => tab.key === keep.key);
			if (at < 0) return;
			const gone = list.filter((_, i) =>
				which === "others" ? i !== at : i > at,
			);
			const scopes = gone.map((tab) => docScope(tab.key));
			if (
				gone.some((tab) =>
					screensRef.current.some(
						(screen) => screen.kind === "viewer" && screen.key === tab.key,
					),
				)
			) {
				scopes.push(...nonViewerScopes());
			}
			askLeave(
				scopes,
				() => {
					if (gone.some((tab) => tab.key === shownKey.current)) showNow(keep);
					for (const tab of gone) dropTab(tab.key);
				},
				showScope,
			);
		},
		[showNow, dropTab, nonViewerScopes, showScope],
	);

	/** Register a document as a desktop tab without switching to it yet. */
	const addDesktopTab = useCallback(
		(request: OpenRequest, background = false): Tab => {
			// A document already open is reused, not opened twice.
			const already = tabsRef.current.find((tab) =>
				sameReopen(tab.request.reopen, request.reopen),
			);
			const tab = already ?? { key: nextKey.current++, request };
			if (!already) {
				tabsRef.current = [...tabsRef.current, tab];
				setTabs(tabsRef.current);
				if (background) {
					const currentKey = shownKey.current;
					const rest = used.current.filter(
						(k) => k !== tab.key && k !== currentKey,
					);
					used.current =
						currentKey !== null
							? [...rest, tab.key, currentKey]
							: [...rest, tab.key];
				}
			}
			if (!background) {
				// Picked to open beside the one on show: the two side by side.
				const left = besideOf.current;
				besideOf.current = null;
				if (left !== null && left !== tab.key)
					setSplit({ left, right: tab.key, ratio: 0.5 });
			}
			return tab;
		},
		[],
	);

	const open = useCallback(
		(request: OpenRequest) => {
			if (!isDesktop) {
				const at = screensRef.current.length - 1;
				const currentTop = screensRef.current[at];
				// On mobile, pushing a viewer unmounts the viewer underneath.
				if (currentTop?.kind === "viewer") {
					askLeave([screenScope(currentTop, at)], () =>
						push({ kind: "viewer", request, key: nextKey.current++ }),
					);
				} else {
					push({ kind: "viewer", request, key: nextKey.current++ });
				}
				return;
			}
			const tab = addDesktopTab(request, false);
			show(tab);
		},
		[push, addDesktopTab, show],
	);
	/** The tab closed last that can be opened again. With Recent files on,
	 * one that was on show is among them: a file that could not be opened is
	 * not, nor one the reader has taken out of the list since. */
	const lastClosed = useCallback(
		() =>
			takeClosed(
				closedTabs.current,
				({ request, seen }) =>
					!settings.keepRecents ||
					!seen ||
					recentList().some((e) => e.id === request.id && !e.unavailable),
			),
		[settings.keepRecents, recentList],
	);
	/** Bring it back at its place in the row. It opens where it was left,
	 * as any recent file does. */
	const reopenTab = useCallback(() => {
		const last = lastClosed();
		if (!last) return;
		closedTabs.current = last.rest;
		const before = tabsRef.current.length;
		const tab = addDesktopTab(last.tab.request);
		if (tabsRef.current.length > before) moveTabTo(tab.key, last.tab.at);
		show(tab);
	}, [lastClosed, addDesktopTab, moveTabTo, show]);
	// Recent files turned off: the tabs closed until then go with them.
	useEffect(() => {
		if (!settings.keepRecents) closedTabs.current = [];
	}, [settings.keepRecents]);
	const replaceTab = useCallback(
		(key: number, request: OpenRequest) => {
			const scopes = [docScope(key), ...nonViewerScopes()];
			askLeave(
				scopes,
				() => {
					const fresh = { key: nextKey.current++, request };
					tabsRef.current = tabsRef.current.map((tab) =>
						tab.key === key ? fresh : tab,
					);
					setTabs(tabsRef.current);
					used.current = used.current.filter((k) => k !== key);
					// In its half, if it had one.
					setSplit((pair) =>
						pair?.left === key
							? { ...pair, left: fresh.key }
							: pair?.right === key
								? { ...pair, right: fresh.key }
								: pair,
					);
					showNow(fresh);
				},
				showScope,
			);
		},
		[nonViewerScopes, showNow, showScope],
	);
	/** A file renamed from Home while a tab has it: the tab reads it from
	 * where it is now, under its new name, and stays where it was. */
	const renamedOpen = useCallback(
		(from: string, now: Pick<OpenRequest, "id" | "name" | "reopen">) => {
			if (!tabsRef.current.some((tab) => tab.request.id === from)) return;
			tabsRef.current = tabsRef.current.map((tab) =>
				tab.request.id === from
					? { ...tab, request: { ...tab.request, ...now, nameVerified: true } }
					: tab,
			);
			setTabs(tabsRef.current);
		},
		[],
	);

	// Back (Alt+Left, a mouse's back button) took the document away:
	// that closes its tab, as the arrow in the bar does.
	const shownBefore = useRef<number | null>(null);
	useEffect(() => {
		const was = shownBefore.current;
		shownBefore.current = current;
		if (!isDesktop || leaving.current) {
			leaving.current = false;
			return;
		}
		const stillOpen = screens.some(
			(screen) => screen.kind === "viewer" && screen.key === was,
		);
		// Back has already asked about what it would lose.
		if (was !== null && !stillOpen) dropTab(was);
	}, [current, screens, dropTab]);

	const pick = useCallback(
		async (replacing?: RecentEntry) => {
			if (picking.current) return;
			picking.current = true;
			try {
				const request = await backend.pickFile();
				if (!request) return;
				// Found again somewhere else: its pin, bookmarks and place go
				// there. Not to a file that can be read only this once, which
				// is not listed: the old row then stays.
				if (replacing && !request.ephemeral) relocate(replacing.id, request);
				open(
					replacing && request.ephemeral
						? { ...request, position: replacing.position }
						: request,
				);
			} catch {
				toast(t("Couldn't show your files. Please try again."));
			} finally {
				picking.current = false;
				besideOf.current = null;
			}
		},
		[open, relocate],
	);

	// --- more than one window (a computer) ---
	const openWindow = useCallback(() => {
		newWindow().catch(() => toast(t("Couldn't open a new window")));
	}, []);
	/** A tab moves to a window of its own. What it would lose is asked
	 * about first, so a document is never left open in both; then where
	 * the reader is goes into Recent files (the new window reads it from
	 * there), the window opens on the file, and the tab closes. */
	const moving = useRef(false);
	const moveToWindow = useCallback(
		function move(tab: Tab) {
			const file = windowFileOf(tab.request);
			if (!file || moving.current) return;
			const scopes = [docScope(tab.key)];
			if (
				screensRef.current.some(
					(screen) => screen.kind === "viewer" && screen.key === tab.key,
				)
			)
				scopes.push(...nonViewerScopes());
			askLeave(
				scopes,
				async () => {
					if (moving.current) return;
					moving.current = true;
					const sameTab = () =>
						tabsRef.current.some(
							(one) =>
								one.key === tab.key && windowFileOf(one.request) === file,
						);
					const retry = () => {
						if (sameTab()) move(tab);
					};
					try {
						capturePositions();
						flushPositions();
						if (!(await whenWritten())) {
							toast(t("Couldn't save that change on this device"), {
								label: t("Try again"),
								run: retry,
							});
							return;
						}
						if (!sameTab()) return;
						await newWindow([file]);
						// A slow disk or window launch leaves time for another edit.
						if (sameTab()) closeTab(tab.key, false);
					} catch {
						toast(t("Couldn't open a new window"), {
							label: t("Try again"),
							run: retry,
						});
					} finally {
						moving.current = false;
					}
				},
				showScope,
			);
		},
		[closeTab, nonViewerScopes, showScope, flushPositions, whenWritten],
	);

	// --- side by side ---
	const twoShown =
		isDesktop &&
		room &&
		!!split &&
		top?.kind === "viewer" &&
		(current === split.left || current === split.right);
	// Read tabs and current through refs so switching tabs does not churn
	// closed FileMenus inside kept tabs.
	const sideBySide = useMemo<SideBySide>(
		() => ({
			on: twoShown,
			room: isDesktop && room,
			get others() {
				return tabsRef.current.filter((tab) => tab.key !== shownKey.current);
			},
			beside: (tab) => {
				const at = shownKey.current;
				if (at === null || tab.key === at) return;
				setSplit({ left: at, right: tab.key, ratio: 0.5 });
				show(tab);
			},
			pickBeside: () => {
				const at = shownKey.current;
				if (at === null) return;
				besideOf.current = at;
				void pick();
			},
			swap: () =>
				setSplit(
					(pair) =>
						pair && {
							left: pair.right,
							right: pair.left,
							ratio: 1 - pair.ratio,
						},
				),
			leave: () => setSplit(null),
		}),
		[twoShown, room, show, pick],
	);
	const halfOf = (tab: Tab): Pane["side"] =>
		twoShown && split
			? tab.key === split.left
				? "left"
				: tab.key === split.right
					? "right"
					: null
			: null;

	const openRecent = useCallback(
		(e: RecentEntry) =>
			open({
				id: e.id,
				name: e.name,
				nameVerified: e.nameVerified !== false,
				size: e.size,
				reopen: e.reopen,
			}),
		[open],
	);

	// Back to what was being read, if the reader asked for that and the
	// app wasn't opened on a file of its own. Not after the page died
	// last time on Android: the document may be what killed it, and
	// opening it again would go round and round.
	const resumed = useRef(false);
	const [launchReady, setLaunchReady] = useState(!isTauri || !isDesktop);
	useEffect(() => {
		const cancel = () => {
			resumed.current = true;
		};
		const cancelOnKey = () => {
			if (!ownsKeys()) return;
			cancel();
		};
		if (screens.length > 1) cancel();
		window.addEventListener("pointerdown", cancel, true);
		window.addEventListener("keydown", cancelOnKey, true);
		return () => {
			window.removeEventListener("pointerdown", cancel, true);
			window.removeEventListener("keydown", cancelOnKey, true);
		};
	}, [screens]);
	/** The reader was told the app restarted; the shell's own word for
	 * it ("restarted") would only say less. */
	const restartSaid = useRef(false);
	const openRecentRef = useRef(openRecent);
	openRecentRef.current = openRecent;
	useEffect(() => {
		if (resumed.current || !settingsReady || !recentsReady) return;
		if (welcome !== false || !launchReady) return;
		if (!settings.reopenLast || !settings.keepRecents) {
			resumed.current = true;
			return;
		}
		let active = true;
		const timer = window.setTimeout(async () => {
			if (!(await isFirstWindow()) || !active || resumed.current) return;
			resumed.current = true;
			const choice = chooseReopen({
				busy:
					screensRef.current.length > 1 ||
					modalOpen() ||
					document.hidden ||
					picking.current,
				arriving: arriving(),
				recents: recentList(),
				crashed: restartedAfterCrash,
			});
			if (choice.kind === "open") openRecentRef.current(choice.entry);
			else if (choice.kind === "skip") {
				restartSaid.current = true;
				toast(
					t("Paperwren had to restart, so it did not reopen the last document"),
				);
			}
		}, 400);
		return () => {
			active = false;
			window.clearTimeout(timer);
		};
	}, [
		settingsReady,
		recentsReady,
		launchReady,
		welcome,
		settings.reopenLast,
		settings.keepRecents,
		recentList,
	]);

	// Android hands over provider addresses or private copies. One
	// decision covers the entire batch leaving the foreground viewer.
	/** The document another app opened with Paperwren, and whether that
	 * started Paperwren: Back on it goes back to that app (#83). */
	const caller = useRef<{
		id: string;
		started: boolean;
		shown: boolean;
	} | null>(null);
	useEffect(() => {
		let live = true;
		const drain = () => {
			const queue = window.__paperwrenFiles ?? [];
			if (!live || !queue.length) return;
			resumed.current = true;
			if (modalOpen() || waitForLeavePrompt(drain)) return;
			const files = queue.splice(0);
			const requests = files.map((f) => {
				// On Android, files arrive directly by their content:// URI
				// without copying them into app storage (#103). Only
				// persistable URIs go into Recent files; ephemeral grants are
				// kept for this session only.
				const request: OpenRequest = f.path.startsWith("content://")
					? {
							id: idForReopen({ kind: "uri", uri: f.path }),
							name: f.name,
							nameVerified: true,
							size: f.size,
							reopen: { kind: "uri", uri: f.path },
							...(f.persisted === false ? { ephemeral: true } : {}),
						}
					: requestForManagedCopy(f.path, f.name, f.size);
				if (f.path.startsWith("content://") && f.persisted === true) {
					noteDocumentKept(f.path);
				}
				return request;
			});
			const stack = screensRef.current;
			const at = stack.length - 1;
			const prior = stack[at];
			const accept = () => {
				if (!live || stack !== screensRef.current) return;
				finishWelcome();
				const last = requests[requests.length - 1];
				const from = files[files.length - 1].caller;
				caller.current =
					from && !isDesktop
						? {
								id: last.id,
								started: from === "started",
								shown:
									prior?.kind === "viewer" &&
									sameReopen(prior.request.reopen, last.reopen),
							}
						: null;
				for (const request of requests) {
					if (isDesktop) open(request);
					else push({ kind: "viewer", request, key: nextKey.current++ });
				}
			};
			if (
				!isDesktop &&
				prior?.kind === "viewer" &&
				requests.some((r) => !sameReopen(prior.request.reopen, r.reopen))
			) {
				askLeave([screenScope(prior, at)], accept);
			} else {
				accept();
			}
		};
		const stop = watchModals(() => queueMicrotask(drain));
		drain();
		window.addEventListener("paperwren-file", drain);
		return () => {
			live = false;
			stop();
			window.removeEventListener("paperwren-file", drain);
		};
	}, [open, push, finishWelcome]);

	// Once the reader leaves the caller-opened viewer (for Home, Settings,
	// or another file), forget the caller so reopening it from Recents
	// does not exit the app.
	useEffect(() => {
		const from = caller.current;
		if (!from) return;
		if (top?.kind === "viewer" && top.request.id === from.id) {
			from.shown = true;
		} else if (from.shown) {
			caller.current = null;
		}
	}, [top]);

	const returnToCaller = useMemo(createCallerReturn, []);
	const finishCaller = useCallback(
		(from: NonNullable<typeof caller.current>, pop: () => void) => {
			const stack = screensRef.current;
			const at = stack.length - 1;
			const current = () =>
				caller.current === from && screensRef.current === stack;
			const retry = () => {
				if (current()) askLeave([screenScope(stack[at], at)], submit);
			};
			const submit = () => {
				return returnToCaller(
					flushAllStores,
					current,
					() => {
						const sent = window.__paperwrenAndroidExtras?.leaveToCaller?.(
							from.started,
						);
						caller.current = null;
						if (!sent || !from.started) pop();
					},
					() =>
						toast(t("Couldn't save that change on this device"), {
							label: t("Try again"),
							run: retry,
						}),
				);
			};
			return submit();
		},
		[returnToCaller],
	);

	// Back on that document, with nothing over it, goes back to the app
	// that opened it, as a viewer does: WhatsApp, a file manager. Started
	// for it, Paperwren ends; already running, it steps behind that app
	// with the document put away, and what was open before stays.
	useEffect(
		() =>
			onLeave((now, pop) => {
				const from = caller.current;
				if (!from || !backToCaller(now, from.id)) return false;
				return finishCaller(from, pop);
			}),
		[onLeave, finishCaller],
	);

	// Desktop: files handed to the window open a tab each. While a modal
	// tool (Fill & sign, Mark up) is active, add them in the background so
	// the modal is never disrupted or silently unmounted.
	const openGiven = useCallback(
		(requests: OpenRequest[]) => {
			if (!requests.length) return;
			// The welcome holds no work: a document takes its place.
			const inBackground = modalOpen() && !welcoming.current;
			finishWelcome();
			if (!isDesktop) {
				for (const request of requests) open(request);
				return;
			}
			let last: Tab | null = null;
			for (const request of requests) {
				last = addDesktopTab(request, inBackground);
			}
			if (last && !inBackground) show(last);
		},
		[open, addDesktopTab, show, finishWelcome],
	);

	// The document the app was started with (double-click, "Open with
	// Paperwren"), and on a Mac one opened that way while it runs.
	// One it was asked to open but cannot is said, not dropped without a
	// word.
	useEffect(
		() =>
			backend.onOpenFiles(
				openGiven,
				(files) => toast(refusedNote(files)),
				(idle) => {
					if (!idle) resumed.current = true;
					setLaunchReady(true);
				},
			),
		[openGiven],
	);

	// Drop a file anywhere on the window to open it.
	const [dropping, setDropping] = useState(false);
	useEffect(
		() => backend.onFileDrop({ hover: setDropping, drop: openGiven }),
		[openGiven],
	);

	const picturesChecked = useRef(false);
	useEffect(() => {
		if (screens.length !== 1 || welcome !== false) return;
		let live = true;
		let timer = 0;
		let generation = 0;
		const schedule = () => {
			const attempt = ++generation;
			const allowed = () =>
				live && attempt === generation && !document.hidden && !modalOpen();
			window.clearTimeout(timer);
			if (!allowed()) return;
			timer = window.setTimeout(() => {
				idle(() => {
					if (!allowed()) return;
					warmReader(allowed);
					if (picturesChecked.current) return;
					void import("@/lib/signatures")
						.then(({ recoverKeptPictures }) => {
							if (!allowed() || picturesChecked.current) return;
							picturesChecked.current = true;
							return recoverKeptPictures();
						})
						// Forms left unfinished for a month go too.
						.then(() => import("@/lib/fillDrafts"))
						.then(({ sweepDrafts }) => sweepDrafts())
						.catch(() => {
							picturesChecked.current = false;
						});
				});
			}, WARM_AFTER);
		};
		schedule();
		const stop = watchModals(schedule);
		document.addEventListener("visibilitychange", schedule);
		return () => {
			live = false;
			window.clearTimeout(timer);
			stop();
			document.removeEventListener("visibilitychange", schedule);
		};
	}, [screens, welcome]);

	// The keyboard, as a desktop reader has it: Ctrl+O opens a file,
	// Ctrl+W closes what is open, Ctrl+F on Home goes to its search (⌘
	// for Ctrl on a Mac). Unhandled browser keys are caught at window,
	// after the document and its viewers have heard them.
	const deep = screens.length > 1;
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			// A field recording a new shortcut owns every key.
			if ((e.target as Element | null)?.closest?.("[data-records-keys]"))
				return;
			const mod = (e.ctrlKey || e.metaKey) && !e.altKey;
			if (isTauri && mod && ["=", "+", "-", "_", "0"].includes(e.key)) {
				// The webview's own zoom would scale the whole app. Zoom
				// belongs to the document: a viewer hears these keys itself
				// (viewer/hooks.ts). Another action can own a reassigned key.
				e.preventDefault();
			}
			if (!ownsKeys()) {
				// Keep the browser's own Open/Close from firing under a modal.
				if (matches(e, "open") || (matches(e, "close") && deep))
					e.preventDefault();
				return;
			}
			if (isDesktop && isFullscreenKey(e)) {
				e.preventDefault();
				toggleFullscreen();
			} else if (
				isDesktop &&
				mod &&
				!e.shiftKey &&
				e.key === "," &&
				!whoHas("Ctrl+,", settings.shortcuts)
			) {
				e.preventDefault();
				if (!screensRef.current.some((s) => s.kind === "settings"))
					push({ kind: "settings" });
			} else if (
				canOpenWindows &&
				comboOf(e) === NEW_WINDOW_KEYS &&
				!whoHas(NEW_WINDOW_KEYS, settings.shortcuts)
			) {
				e.preventDefault();
				openWindow();
			} else if (isDesktop && asksReopen(e)) {
				e.preventDefault();
				if (!e.repeat) reopenTab();
			} else if (matches(e, "open")) {
				e.preventDefault();
				pick();
			} else if (matches(e, "close") && deep) {
				e.preventDefault();
				if (shownKey.current !== null) closeTab(shownKey.current);
				else close();
			} else if (
				isDesktop &&
				e.ctrlKey &&
				!e.altKey &&
				(e.key === "Tab" || /^[1-9]$/.test(e.key)) &&
				tabsRef.current.length > 1
			) {
				// Ctrl+Tab and Ctrl+Shift+Tab step through the tabs; Ctrl+1 to
				// Ctrl+8 go to one, Ctrl+9 to the last.
				e.preventDefault();
				const list = tabsRef.current;
				const at = list.findIndex((tab) => tab.key === shownKey.current);
				const to =
					e.key === "Tab"
						? (at + (e.shiftKey ? -1 : 1) + list.length) % list.length
						: e.key === "9"
							? list.length - 1
							: Math.min(Number(e.key) - 1, list.length - 1);
				show(list[to]);
			} else if (
				isDesktop &&
				e.ctrlKey &&
				e.shiftKey &&
				!e.altKey &&
				(e.key === "PageUp" || e.key === "PageDown") &&
				shownKey.current !== null
			) {
				// Ctrl+Shift+Page Up and Down move the tab on show one place
				// back or on in the row, as in a browser.
				e.preventDefault();
				const at = tabsRef.current.findIndex(
					(tab) => tab.key === shownKey.current,
				);
				moveTabTo(shownKey.current, at + (e.key === "PageUp" ? -1 : 1));
			} else if (
				e.altKey &&
				!e.ctrlKey &&
				e.key === "ArrowLeft" &&
				deep &&
				// On a Mac ⌥← in a field moves the caret a word back.
				!(isMac && (e.target as Element | null)?.closest?.("input, textarea"))
			) {
				// Alt+Left goes back, as in a browser.
				e.preventDefault();
				back();
			} else if (matches(e, "find") && !(e.ctrlKey && e.metaKey)) {
				if (!deep) {
					e.preventDefault();
					document
						.querySelector<HTMLInputElement>('[data-testid="home"] input')
						?.focus();
				}
			}
		};
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [
		pick,
		back,
		close,
		closeTab,
		show,
		deep,
		moveTabTo,
		reopenTab,
		push,
		openWindow,
		settings.shortcuts,
	]);

	// Ctrl+wheel, which is also how a trackpad pinch arrives: the same
	// rule as the zoom keys above. A viewer takes it for its document
	// first; here it is only kept from the webview.
	useEffect(() => {
		if (!isTauri) return;
		const onWheel = (e: WheelEvent) => {
			if (e.ctrlKey || e.metaKey) e.preventDefault();
		};
		window.addEventListener("wheel", onWheel, { passive: false });
		return () => window.removeEventListener("wheel", onWheel);
	}, []);

	useEffect(() => (isDesktop ? watchFullscreen() : undefined), []);

	// The row of tabs: while two documents or more are open, or one is
	// open behind Home or Settings.
	const stripShown =
		isDesktop &&
		!welcome &&
		(tabs.length > 1 || (tabs.length > 0 && current === null));
	useEffect(() => {
		document.documentElement.classList.toggle("tabbed", stripShown);
	}, [stripShown]);

	// A Mac's menu bar follows the language and active shortcuts.
	// biome-ignore lint/correctness/useExhaustiveDependencies: built again when the language changes
	useEffect(() => {
		if (!isTauri || !sharesFrame) return;
		import("@/lib/macMenu")
			.then(({ installMenu }) =>
				installMenu({
					settings: () => {
						if (!ownsKeys() || whoHas("Ctrl+,", settings.shortcuts)) return;
						if (!screensRef.current.some((s) => s.kind === "settings"))
							push({ kind: "settings" });
					},
					newWindow: () => {
						if (ownsKeys()) openWindow();
					},
				}),
			)
			.catch(() => {});
	}, [lang, push, openWindow, settings.shortcuts]);
	const viewing = screens[screens.length - 1]?.kind === "viewer";
	useEffect(() => {
		if (!isTauri || !sharesFrame) return;
		import("@/lib/macMenu")
			.then(({ setMenuViewing }) => setMenuViewing(viewing))
			.catch(() => {});
	}, [viewing]);

	useEffect(expireScans, []);

	// Android: the shell cannot translate, so a hand-off that fails there
	// is said here, and so is a run that ended in a crash.
	const [crash, setCrash] = useState<string | null>(null);
	useEffect(() => {
		const say = (code: string) => {
			if (code === "closed") {
				const report = window.__paperwrenAndroidExtras?.crashReport?.();
				toast(
					t("Paperwren closed unexpectedly"),
					report
						? {
								label: t("Show details"),
								run: () => setCrash(report),
								// It comes while the first screen is still new.
								lasts: 12_000,
							}
						: undefined,
				);
				return true;
			}
			if (code === "scan-recovered") {
				resumed.current = true;
				push({ kind: "tools", tool: "scan" });
				return true;
			}
			if (code === "pick-interrupted") {
				resumed.current = true;
				toast(t("Selection was interrupted. Choose again."));
				return true;
			}
			if (code === "save-interrupted") {
				resumed.current = true;
				toast(
					t(
						"Saving was interrupted. Check the destination before trying again.",
					),
				);
				return true;
			}
			if (code === "scan-interrupted") {
				resumed.current = true;
				// Its earlier pages are in the scanner, to go on with.
				if (scanKept()) push({ kind: "tools", tool: "scan" });
				toast(t("The photo was interrupted. Take it again."));
				return true;
			}
			if (code === "restarted" && restartSaid.current) return true;
			toast(
				code === "share"
					? t("Couldn't share this file. Save a copy and send that instead.")
					: code === "open-with"
						? t("No other app can open this file")
						: code === "print"
							? t(
									"Couldn't start printing. Check that a printer is set up, then try again.",
								)
							: code === "restarted"
								? t("Paperwren had to restart")
								: code === "text"
									? t("Couldn't open the shared text")
									: t("Couldn't open that file. Try choosing it again."),
			);
			return true;
		};
		window.__paperwrenNativeError = say;
		return () => {
			if (window.__paperwrenNativeError === say)
				window.__paperwrenNativeError = undefined;
		};
	}, [push]);

	// The documents open here (every tab, both halves side by side) are
	// never saved over: a copy goes somewhere else, and a save the reader
	// points at one of them is refused, saying why.
	useLayoutEffect(() => {
		const documents = [
			...tabs.map((tab) => tab.request.reopen),
			...screens.map((screen) =>
				screen.kind === "viewer"
					? screen.request.reopen
					: screen.kind === "tools"
						? screen.file?.reopen
						: undefined,
			),
		];
		retainMemoryFiles(documents);
		holdOpen("documents", documents);
	}, [tabs, screens]);
	useEffect(() => onSaveRefused((note) => toast(t(note))), []);
	// A setting, a bookmark, a mark or the recent list that could not be
	// written is said, and can be tried again (lib/storedValue).
	useEffect(
		() =>
			onStoreFailed((retry, message) =>
				toast(message ?? t("Couldn't save that change on this device"), {
					label: t("Try again"),
					run: retry,
				}),
			),
		[],
	);

	// A desktop app has no "Reload" or "Back" menu on a right-click, and
	// the webview's own menu acts on the app, not the document (its
	// "Print" prints the app). Fields keep their menu; selected text gets
	// a small one of ours.
	const [picked, setPicked] = useState<{
		text: string;
		paneKey: number | null;
	} | null>(null);
	const focusPane = useCallback(
		(key: number | null) => {
			if (key === null || key === shownKey.current) return false;
			const tab = tabsRef.current.find((one) => one.key === key);
			if (!tab) return false;
			show(tab);
			return true;
		},
		[show],
	);
	useEffect(() => {
		if (!isDesktop) return;
		const onMenu = (e: MouseEvent) => {
			// A list row has already opened its own menu.
			if (e.defaultPrevented) return;
			if ((e.target as Element | null)?.closest?.("input, textarea")) return;
			e.preventDefault();
			const text = window.getSelection()?.toString().trim();
			if (!text) return;
			const side = (e.target as Element | null)?.closest?.<HTMLElement>(
				"[data-pane]",
			)?.dataset.pane;
			const pair = splitRef.current;
			const paneKey =
				side === "left"
					? (pair?.left ?? null)
					: side === "right"
						? (pair?.right ?? null)
						: null;
			focusPane(paneKey);
			setPicked({ text, paneKey });
		};
		window.addEventListener("contextmenu", onMenu);
		return () => window.removeEventListener("contextmenu", onMenu);
	}, [focusPane]);
	const copyPicked = () => {
		const text = picked?.text ?? "";
		setPicked(null);
		const ask = new CustomEvent(COPY_EVENT, { detail: text, cancelable: true });
		if (!window.dispatchEvent(ask)) return;
		navigator.clipboard
			?.writeText(text)
			.then(() => toast(t("Copied")))
			.catch(() => toast(t("Couldn't copy. Please try again.")));
	};
	const dispatchForPicked = (event: Event) => {
		const paneKey = picked?.paneKey ?? null;
		setPicked(null);
		if (focusPane(paneKey)) {
			requestAnimationFrame(() => window.dispatchEvent(event));
		} else {
			window.dispatchEvent(event);
		}
	};
	const kept = keptTabs(tabs, used.current);
	// A tab with work it would lose stays drawn, however many are opened
	// after it.
	const guarded = useSyncExternalStore(onGuardsChange, guardedScopes);
	for (const tab of tabs)
		if (guarded.split(" ").includes(docScope(tab.key))) kept.add(tab.key);

	// Opened from another app, Paperwren stays out of the phone's recent
	// apps (#83). With a tool open, or work not saved yet, someone who
	// leaves to look something up must find it there again.
	const working =
		guarded !== "" || screens.some((screen) => screen.kind === "tools");
	useEffect(() => {
		if (working) window.__paperwrenAndroidExtras?.showInRecents?.();
	}, [working]);

	// What Home and the documents are handed, the same at every render:
	// they are drawn again for what they show, not each time Root is.
	const onOpenFile = useCallback(() => pick(), [pick]);
	const onSettings = useCallback(() => push({ kind: "settings" }), [push]);
	const onTools = useCallback(
		(tool?: ToolId) => push({ kind: "tools", tool }),
		[push],
	);
	const onNotes = useCallback(() => push({ kind: "notes" }), [push]);
	const openTools = useCallback(
		(tool: string | undefined, file: OpenRequest) =>
			push({ kind: "tools", tool, file }),
		[push],
	);
	/** A desktop's tabs. */
	const tabCalls = useMemo<DocCalls>(
		() => ({
			close: closeTab,
			replace: replaceTab,
			open,
			tools: openTools,
			locate: (key, id) => {
				const entry = recentList().find((e) => e.id === id);
				closeTab(key, false);
				pick(entry);
			},
			focus: (key) => {
				if (key === shownKey.current) return;
				const tab = tabsRef.current.find((one) => one.key === key);
				if (tab) show(tab);
			},
		}),
		[closeTab, replaceTab, open, openTools, pick, show, recentList],
	);
	/** A phone's one document on top. */
	const stackCalls = useMemo<DocCalls>(
		() => ({
			close: closeViewer,
			replace: (key, request) => {
				const stack = screensRef.current;
				const at = stack.length - 1;
				const currentTop = stack[at];
				if (currentTop?.kind !== "viewer" || currentTop.key !== key) return;
				askLeave([screenScope(currentTop, at)], () => {
					if (screensRef.current === stack)
						replace({ kind: "viewer", request, key: nextKey.current++ });
				});
			},
			open,
			tools: openTools,
			locate: (key, id) => {
				if (shownKey.current !== key) return;
				const entry = recentList().find((e) => e.id === id);
				// Locating a replacement stays in this app.
				close();
				void pick(entry);
			},
			focus: () => {},
		}),
		[closeViewer, close, replace, open, openTools, pick, recentList],
	);
	const narrowLeft = narrowHalves[0] === "1";
	const narrowRight = narrowHalves[1] === "1";

	return (
		<>
			<KeptHome
				away={deep}
				onOpenFile={onOpenFile}
				onOpenRecent={openRecent}
				onOpenRequest={open}
				onSettings={onSettings}
				onTools={onTools}
				onNotes={onNotes}
				onNewWindow={canOpenWindows ? openWindow : undefined}
				onRenamed={renamedOpen}
				lang={lang}
				keys={settings.shortcuts}
			/>
			{screens.map((screen, i) => {
				const atTop = i === screens.length - 1;
				if (screen.kind === "settings")
					return (
						<ErrorBoundary key="settings" resetKey="settings" onClose={close}>
							<SettingsScreen />
						</ErrorBoundary>
					);
				// What a screen would lose is asked about when it goes.
				const scope = screenScope(screen, i);
				if (screen.kind === "notes")
					return (
						<ErrorBoundary key="notes" resetKey={scope} onClose={close}>
							<LeaveScope.Provider value={scope}>
								<Suspense fallback={<ScreenLoading />}>
									<NotesScreen />
								</Suspense>
							</LeaveScope.Provider>
						</ErrorBoundary>
					);
				if (screen.kind === "tools")
					return (
						<ErrorBoundary key={`tools-${i}`} resetKey={scope} onClose={close}>
							<LeaveScope.Provider value={scope}>
								<Suspense fallback={<ScreenLoading />}>
									<ToolsScreen
										start={screen.tool as ToolId | undefined}
										file={screen.file}
										onOpen={open}
									/>
								</Suspense>
							</LeaveScope.Provider>
						</ErrorBoundary>
					);
				// A document under another one (several shared at once, a file
				// dropped while reading) is not kept in memory: Back opens it
				// again, where the reader left it. A desktop draws its tabs
				// below instead.
				if (isDesktop || screen.kind !== "viewer" || !atTop) return null;
				return (
					<ErrorBoundary
						key={screen.key}
						resetKey={screen.key}
						onClose={() => stackCalls.close(screen.key)}
						closeLabel={t("Close")}
					>
						<Suspense fallback={<OpeningView name={screen.request.name} />}>
							<DocView
								docKey={screen.key}
								request={screen.request}
								active={atTop}
								tabbed={false}
								visible
								side={null}
								ratio={0.5}
								narrow={false}
								calls={stackCalls}
								lang={lang}
								keys={settings.shortcuts}
							/>
						</Suspense>
					</ErrorBoundary>
				);
			})}
			<SideBySideContext.Provider value={sideBySide}>
				{isDesktop &&
					tabs
						.filter(
							(tab) =>
								tab.key === current ||
								tab.key === split?.left ||
								tab.key === split?.right ||
								kept.has(tab.key),
						)
						.map((tab) => {
							const half = halfOf(tab);
							const shown = tab.key === current && top?.kind === "viewer";
							const visible = half !== null || shown;
							return (
								<ErrorBoundary
									key={tab.key}
									resetKey={tab.key}
									hidden={!visible}
									onClose={() => dropTab(tab.key)}
									closeLabel={t("Close")}
								>
									<Suspense
										fallback={
											tab.key === current ? (
												<OpeningView name={tab.request.name} />
											) : null
										}
									>
										<DocView
											docKey={tab.key}
											request={tab.request}
											// Under Settings, or behind another tab: kept, not shown.
											// Side by side, the half on show has the keyboard.
											active={shown}
											tabbed
											inStrip={tabs.length > 1}
											visible={visible}
											side={half}
											ratio={ratio}
											narrow={
												half === "left"
													? narrowLeft
													: half === "right" && narrowRight
											}
											calls={tabCalls}
											lang={lang}
											keys={settings.shortcuts}
										/>
									</Suspense>
								</ErrorBoundary>
							);
						})}
			</SideBySideContext.Provider>
			{twoShown && split && (
				<ErrorBoundary fallback={null} resetKey={split}>
					<Suspense fallback={null}>
						<SplitDivider
							ratio={ratio}
							onRatio={(next) =>
								setSplit(
									(pair) =>
										pair && {
											...pair,
											ratio: clampRatio(next, window.innerWidth),
										},
								)
							}
						/>
					</Suspense>
				</ErrorBoundary>
			)}
			{stripShown && (
				<ErrorBoundary fallback={null}>
					<Suspense fallback={null}>
						<TabStrip
							tabs={tabs}
							current={current}
							beside={
								twoShown && split
									? current === split.left
										? split.right
										: split.left
									: null
							}
							onShow={show}
							onClose={(tab) => closeTab(tab.key)}
							onHome={goHome}
							onMove={(tab, to) => moveTabTo(tab.key, to)}
							onCloseOthers={(tab) => closeAround(tab, "others")}
							onCloseAfter={(tab) => closeAround(tab, "after")}
							lastClosed={() => lastClosed()?.tab.request.name ?? null}
							onReopen={reopenTab}
							onBeside={sideBySide.room ? sideBySide.beside : undefined}
							onNewWindow={moveToWindow}
						/>
					</Suspense>
				</ErrorBoundary>
			)}
			{welcome && (
				<ErrorBoundary fallback={null} resetKey={welcome}>
					<Suspense fallback={null}>
						<Onboarding onDone={finishWelcome} onOpenFile={onOpenFile} />
					</Suspense>
				</ErrorBoundary>
			)}
			{dropping && <DropHint />}
			<Sheet
				open={picked !== null}
				title={t("Selected text")}
				onClose={() => setPicked(null)}
				testId="selection-menu"
			>
				{picked !== null && (
					<>
						<SheetItem
							icon={<Copy size={20} />}
							shortcut="Ctrl+C"
							onClick={copyPicked}
							testId="selection-copy"
						>
							{t("Copy")}
						</SheetItem>
						{deep && (
							<>
								<SheetItem
									icon={<TextSelect size={20} />}
									shortcut="Ctrl+A"
									onClick={() => dispatchForPicked(new Event(SELECT_ALL_EVENT))}
								>
									{t("Select all")}
								</SheetItem>
								<SheetItem
									icon={<Search size={20} />}
									onClick={() => {
										// One line of it, and not a whole page of it.
										const text = picked.text.split(/\r?\n/)[0].slice(0, 120);
										dispatchForPicked(
											new CustomEvent(FIND_EVENT, { detail: text }),
										);
									}}
									testId="selection-find"
								>
									{t("Find this text")}
								</SheetItem>
							</>
						)}
					</>
				)}
			</Sheet>
			<LinkGuard />
			<LeaveHost show={showScope} />
			<ToastHost />
			{crash !== null && (
				<ErrorBoundary fallback={null}>
					<Suspense fallback={null}>
						<CrashDetails report={crash} onClose={() => setCrash(null)} />
					</Suspense>
				</ErrorBoundary>
			)}
			<ErrorBoundary fallback={null}>
				<Suspense fallback={null}>
					<UpdateHost
						paused={welcome !== false}
						over={!deep ? "home" : viewing ? "document" : "screen"}
						show={showScope}
					/>
				</Suspense>
			</ErrorBoundary>
			<WindowControls />
		</>
	);
}

export default function App() {
	return (
		<SettingsProvider>
			<NavigationProvider>
				<RecentsProvider>
					<Root />
				</RecentsProvider>
			</NavigationProvider>
		</SettingsProvider>
	);
}
