import {
	type NavState,
	type Screen,
	canGoBack,
	initialNav,
	navReducer,
} from "@/lib/navigation";
import {
	type ReactNode,
	createContext,
	useCallback,
	useContext,
	useEffect,
	useLayoutEffect,
	useMemo,
	useReducer,
	useRef,
} from "react";
import { LeaveScope, askLeave, screenScope } from "./leave";

declare global {
	interface Window {
		/** Android Back bridge: returns true when the app consumed Back. */
		__paperwrenHandleBack?: () => boolean;
	}
}

interface NavApi extends NavActions {
	state: NavState;
}

type Leave = (state: NavState, pop: () => void) => boolean | Promise<void>;

interface NavActions {
	push: (screen: Screen) => void;
	/** Put a screen in place of the one on top. */
	replace: (screen: Screen) => void;
	back: () => boolean;
	/** Leave the screen on top, whatever it has open: a document's
	 * close arrow and Ctrl+W close the document, where Back may first
	 * retrace a step inside it. */
	close: () => void;
	/** A viewer arrow can return to Android without following an in-file trail. */
	closeViewer: (key: number) => void;
	/** Show exactly these screens over Home (none: Home itself). */
	reset: (screens: Screen[]) => void;
	/** Register an open overlay; its `close` runs when Back targets it. */
	registerOverlay: (id: string, close: () => void) => () => void;
	closeOverlay: (id: string, close: () => void) => void;
	/** Give Back a way out of the app before it pops a screen: `leave`
	 * answers true when it has left (Android: back to the app that
	 * opened the document). */
	onLeave: (leave: Leave) => () => void;
}

// Four contexts, so a reader is drawn again only for what it reads: an
// overlay opening (a menu, a dialog) changes the state but not the
// screens, Home-on-top changes only when Home is covered or uncovered,
// and the actions never change.
const NavStateContext = createContext<NavState | null>(null);
const NavScreensContext = createContext<Screen[] | null>(null);
const NavHomeTopContext = createContext<boolean | null>(null);
const NavActionsContext = createContext<NavActions | null>(null);

export function NavigationProvider({ children }: { children: ReactNode }) {
	const [state, dispatch] = useReducer(navReducer, initialNav);
	const stateRef = useRef(state);
	stateRef.current = state;
	const closers = useRef(new Map<string, () => void>());
	// Overlays whose close handler is running. A handler may itself go
	// Back (the viewer's error dialog closes by popping the viewer); that
	// nested call must skip the overlay being closed, or Back would call
	// the same handler forever and the dialog could never close.
	const closing = useRef(new Set<string>());
	// A refusal or a pending save still owns Back. Only the actual
	// unmount unregisters it. Synchronous nested Back skips its caller.
	const closeOverlay = useCallback((id: string, close: () => void) => {
		if (closing.current.has(id)) return;
		closing.current.add(id);
		try {
			close();
		} finally {
			closing.current.delete(id);
		}
	}, []);

	const leaveRef = useRef<Leave | null>(null);
	const onLeave = useCallback((leave: Leave) => {
		leaveRef.current = leave;
		return () => {
			if (leaveRef.current === leave) leaveRef.current = null;
		};
	}, []);

	// Back and the viewer arrow ask once. A warm Android return can
	// finish long after Discard. Its pop is valid only for this stack.
	const pendingExit = useRef<Screen[] | null>(null);
	const leaveScreen = useCallback((current: NavState) => {
		const { screens } = current;
		if (pendingExit.current === screens) return true;
		const at = screens.length - 1;
		const screen = screens[at];
		if (at < 1) return false;
		const pop = () => {
			if (stateRef.current.screens === screens)
				dispatch({ type: "pop", expected: screen });
		};
		askLeave([screenScope(screen, at)], () => {
			if (stateRef.current.screens !== screens) return;
			const result = leaveRef.current?.({ screens, overlays: [] }, pop);
			if (!result) pop();
			else if (typeof result !== "boolean") {
				pendingExit.current = screens;
				return result.finally(() => {
					if (pendingExit.current === screens) pendingExit.current = null;
				});
			}
		});
		return true;
	}, []);
	const closeViewer = useCallback(
		(key: number) => {
			const current = stateRef.current;
			const screen = current.screens[current.screens.length - 1];
			if (screen?.kind === "viewer" && screen.key === key) leaveScreen(current);
		},
		[leaveScreen],
	);

	const back = useCallback(() => {
		const current = stateRef.current;
		const open = current.overlays.filter((id) => !closing.current.has(id));
		const top = open[open.length - 1];
		if (top) {
			const close = closers.current.get(top);
			if (!close) {
				dispatch({ type: "overlay-close", id: top });
				return true;
			}
			closeOverlay(top, close);
			return true;
		}
		return leaveScreen(current);
	}, [closeOverlay, leaveScreen]);

	const registerOverlay = useCallback((id: string, close: () => void) => {
		closers.current.set(id, close);
		dispatch({ type: "overlay-open", id });
		return () => {
			closers.current.delete(id);
			dispatch({ type: "overlay-close", id });
		};
	}, []);

	const push = useCallback(
		(screen: Screen) => dispatch({ type: "push", screen }),
		[],
	);
	const close = useCallback(() => {
		const { screens } = stateRef.current;
		const at = screens.length - 1;
		const screen = screens[at];
		if (at < 1) return;
		askLeave([screenScope(screen, at)], () => {
			if (stateRef.current.screens === screens)
				dispatch({ type: "pop", expected: screen });
		});
	}, []);
	const reset = useCallback(
		(screens: Screen[]) => dispatch({ type: "reset", screens }),
		[],
	);
	const replace = useCallback(
		(screen: Screen) => dispatch({ type: "replace", screen }),
		[],
	);

	useEffect(() => {
		window.__paperwrenHandleBack = back;
		return () => {
			if (window.__paperwrenHandleBack === back)
				window.__paperwrenHandleBack = undefined;
		};
	}, [back]);

	// Browser/desktop: keep one history entry above the base while the
	// app has somewhere to go back to, so the browser Back button and
	// mouse back button behave like Android Back.
	const armed = useRef(false);
	useEffect(() => {
		const needs = canGoBack(state);
		if (needs && !armed.current) {
			window.history.pushState({ paperwren: true }, "");
			armed.current = true;
		}
	}, [state]);
	useEffect(() => {
		const onPop = () => {
			armed.current = false;
			back();
			if (canGoBack(stateRef.current)) {
				window.history.pushState({ paperwren: true }, "");
				armed.current = true;
			}
		};
		window.addEventListener("popstate", onPop);
		return () => window.removeEventListener("popstate", onPop);
	}, [back]);

	const actions = useMemo(
		() => ({
			push,
			replace,
			back,
			close,
			closeViewer,
			reset,
			registerOverlay,
			closeOverlay,
			onLeave,
		}),
		[
			push,
			replace,
			back,
			close,
			closeViewer,
			reset,
			registerOverlay,
			closeOverlay,
			onLeave,
		],
	);
	const isHomeTop = state.screens.length === 1;
	return (
		<NavActionsContext.Provider value={actions}>
			<NavHomeTopContext.Provider value={isHomeTop}>
				<NavScreensContext.Provider value={state.screens}>
					<NavStateContext.Provider value={state}>
						{children}
					</NavStateContext.Provider>
				</NavScreensContext.Provider>
			</NavHomeTopContext.Provider>
		</NavActionsContext.Provider>
	);
}

/** The state and every action: the reader is drawn again at every
 * change, an overlay opening or closing included. */
export function useNav(): NavApi {
	const state = useContext(NavStateContext);
	const actions = useNavActions();
	if (!state) throw new Error("useNav must be used inside NavigationProvider");
	return useMemo(() => ({ state, ...actions }), [state, actions]);
}

/** The screens over Home: the same array while only overlays change. */
export function useNavScreens(): Screen[] {
	const screens = useContext(NavScreensContext);
	if (!screens)
		throw new Error("useNavScreens must be used inside NavigationProvider");
	return screens;
}

/** Whether Home is the top screen: changes only when Home is covered or
 * uncovered, not when switching documents or tools above it. */
export function useIsHomeTop(): boolean {
	const value = useContext(NavHomeTopContext);
	if (value === null)
		throw new Error("useIsHomeTop must be used inside NavigationProvider");
	return value;
}

/** What moves between screens and overlays. The same functions at
 * every render: the reader is never drawn again for them. */
export function useNavActions(): NavActions {
	const ctx = useContext(NavActionsContext);
	if (!ctx)
		throw new Error("useNavActions must be used inside NavigationProvider");
	return ctx;
}

/** While `open`, Back closes this overlay before anything else. */
export function useBackClose(
	id: string,
	open: boolean,
	close: () => void,
	portal = false,
): () => void {
	const { registerOverlay, closeOverlay } = useNavActions();
	const scope = useContext(LeaveScope);
	const screens = useNavScreens();
	const at = screens.length - 1;
	// A portal can ask for a decision on behalf of a covered editor.
	// Its dialog is visible even when the editor's own Back is suspended.
	const active =
		portal || scope === "app" || scope === screenScope(screens[at], at);
	const closeRef = useRef(close);
	closeRef.current = close;
	useLayoutEffect(() => {
		if (!open || !active) return;
		return registerOverlay(id, () => closeRef.current());
	}, [id, open, active, registerOverlay]);
	return useCallback(() => {
		closeOverlay(id, closeRef.current);
	}, [id, closeOverlay]);
}
