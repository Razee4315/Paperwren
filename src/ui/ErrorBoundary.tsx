import { t } from "@/lib/i18n";
import { Component, type ReactNode } from "react";
import { ErrorArt } from "./Art";
import { Button } from "./Button";
import { StateView } from "./Misc";

export interface ErrorBoundaryProps {
	children: ReactNode;
	/** Reset the error state whenever this value changes. */
	resetKey?: unknown;
	/** Optional action to leave the failed screen or close the failed tab. */
	onClose?: () => void;
	/** Label for the close/back button (defaults to "Back"). */
	closeLabel?: string;
	/** Custom fallback, or `null` for non-critical lazy chrome chunks. */
	fallback?: ReactNode;
	/** Hide the fallback surface (e.g. a background kept tab). */
	hidden?: boolean;
	testId?: string;
}

interface ErrorBoundaryState {
	failed: boolean;
	prevResetKey: unknown;
}

/**
 * Catches unexpected rendering or lazy-chunk failures so a broken screen,
 * tab or tool shows an honest recovery view instead of a blank window.
 */
export class ErrorBoundary extends Component<
	ErrorBoundaryProps,
	ErrorBoundaryState
> {
	state: ErrorBoundaryState = {
		failed: false,
		prevResetKey: this.props.resetKey,
	};

	static getDerivedStateFromError(): Partial<ErrorBoundaryState> {
		return { failed: true };
	}

	static getDerivedStateFromProps(
		props: ErrorBoundaryProps,
		state: ErrorBoundaryState,
	): Partial<ErrorBoundaryState> | null {
		if (!Object.is(props.resetKey, state.prevResetKey)) {
			return { failed: false, prevResetKey: props.resetKey };
		}
		return null;
	}

	private reset = () => {
		this.setState({ failed: false });
	};

	render() {
		if (!this.state.failed) return this.props.children;
		if (this.props.hidden) return null;
		if (this.props.fallback !== undefined) return this.props.fallback;
		return (
			<div
				role="alert"
				style={{
					position: "fixed",
					inset: "var(--tab-strip, 0px) 0 0",
					zIndex: 25,
					background: "var(--page-bg, var(--canvas))",
				}}
			>
				<StateView
					icon={<ErrorArt />}
					title={t("Something went wrong")}
					testId={this.props.testId ?? "error-boundary"}
					action={
						<div
							style={{
								display: "flex",
								gap: 8,
								flexWrap: "wrap",
								justifyContent: "center",
							}}
						>
							<Button onClick={this.reset}>{t("Try again")}</Button>
							{this.props.onClose ? (
								<Button
									variant="secondary"
									onClick={() => {
										this.reset();
										this.props.onClose?.();
									}}
								>
									{this.props.closeLabel ?? t("Back")}
								</Button>
							) : (
								<Button
									variant="secondary"
									onClick={() => window.location.reload()}
								>
									{t("Reload")}
								</Button>
							)}
						</div>
					}
				>
					{t("Your files are untouched.")}
				</StateView>
			</div>
		);
	}
}
