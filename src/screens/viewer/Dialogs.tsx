import { pageNumberIn } from "@/lib/digits";
import { msg, t } from "@/lib/i18n";
import { useSidePanel } from "@/lib/sideRoom";
import { Button, Dialog, IconButton } from "@/ui";
import { Eye, EyeOff } from "lucide-react";
import { useEffect, useId, useState } from "react";
import s from "./Shell.module.css";

interface PageJumpProps {
	page: number;
	pages: number;
	onGo: (page: number) => void;
	/** The page's own label where the document numbers its pages
	 * itself ("iv"); shown in place of the count. */
	label?: string | null;
	/** The page that what was typed names, where the document has its
	 * own labels ("iv"); null when it names none. Defaults to a plain
	 * number from 1 to `pages`. */
	pageFor?: (text: string) => number | null;
	/** What is being counted, for the words around the number. */
	what?: "page" | "slide";
	testId: string;
	/** A test id for the counter itself, where one is already in use. */
	counterTestId?: string;
}

const WORDS = {
	page: {
		go: msg("Go to page"),
		field: msg("Page number, 1 to {pages}"),
		at: msg("Page {page} of {pages}. Go to page"),
	},
	slide: {
		go: msg("Go to slide"),
		field: msg("Slide number, 1 to {pages}"),
		at: msg("Slide {page} of {pages}. Go to slide"),
	},
} as const;

/** On a wide screen the page number is a field in the bar. Type a
 * number, press Enter. */
function PageField({
	page,
	pages,
	onGo,
	label,
	pageFor,
	what = "page",
	testId,
	counterTestId,
}: PageJumpProps) {
	const words = WORDS[what];
	const shown = label || String(page);
	// What is being typed; null while the field just shows the page.
	const [draft, setDraft] = useState<string | null>(null);
	const [invalid, setInvalid] = useState(false);
	const errorId = useId();
	// The page that was typed, or null; also for a label or for digits
	// typed on an Urdu or Arabic keyboard.
	const target = (text: string) =>
		pageFor ? pageFor(text) : pageNumberIn(text, pages);
	const validate = () => {
		const text = (draft ?? "").trim();
		const valid = !text || target(text) !== null;
		setInvalid(!valid);
		return valid;
	};
	const submit = () => {
		if (!validate()) return;
		const text = (draft ?? "").trim();
		const n = text ? target(text) : null;
		if (n !== null) onGo(n);
		setDraft(null);
	};
	return (
		<form
			className={s.pageField}
			// "3 / 12" reads the same way in every language.
			dir="ltr"
			onSubmit={(e) => {
				e.preventDefault();
				submit();
				(document.activeElement as HTMLElement | null)?.blur();
			}}
		>
			<input
				dir="ltr"
				inputMode="numeric"
				autoComplete="off"
				spellCheck={false}
				value={draft ?? shown}
				style={{
					width: `${Math.max(String(pages).length, shown.length) + 2.5}ch`,
				}}
				onFocus={(e) => {
					setDraft(draft ?? shown);
					// A digit can follow G before the next frame.
					e.currentTarget.select();
				}}
				onChange={(e) => {
					setDraft(e.target.value);
					if (invalid) setInvalid(false);
				}}
				onBlur={() => {
					if (validate()) setDraft(null);
				}}
				aria-invalid={invalid || undefined}
				aria-describedby={invalid ? errorId : undefined}
				onKeyDown={(e) => {
					if (e.key === "Escape") {
						setInvalid(false);
						setDraft(null);
						e.currentTarget.blur();
					}
				}}
				aria-label={t(words.field, { pages })}
				title={t(words.go)}
				// G puts the keyboard here (Shell).
				data-page-field=""
				data-testid={`${testId}-page-field`}
			/>
			<span data-testid={counterTestId ?? `${testId}-page`}>
				{label && label !== String(page)
					? `(${page} / ${pages})`
					: `/ ${pages}`}
			</span>
			{invalid && (
				<span id={errorId} className={s.pageError} aria-live="polite">
					{t("Use a whole number, 1 or more.")} {t(words.field, { pages })}
				</span>
			)}
		</form>
	);
}

/** "3 / 12" in the bottom bar; tap it to go to a page by number. */
export function PageJump(props: PageJumpProps) {
	const { page, pages, onGo, label, pageFor, what = "page", testId } = props;
	const { counterTestId } = props;
	const words = WORDS[what];
	const [open, setOpen] = useState(false);
	const [value, setValue] = useState("");
	const [invalid, setInvalid] = useState(false);
	const errorId = useId();
	// A turn while entering a number must not dismiss the phone dialog.
	const beside = useSidePanel();
	if (beside && !open) return <PageField {...props} />;
	const go = () => {
		const n = pageFor ? pageFor(value) : pageNumberIn(value, pages);
		if (n === null) {
			setInvalid(true);
			return;
		}
		setInvalid(false);
		onGo(n);
		setOpen(false);
	};
	return (
		<>
			<button
				type="button"
				className={s.pill}
				onClick={() => {
					setValue(String(page));
					setInvalid(false);
					setOpen(true);
				}}
				aria-label={t(words.at, { page, pages })}
				title={t(words.go)}
				data-testid={counterTestId ?? `${testId}-page`}
			>
				{/* "3 / 12" reads the same way in every language. */}
				<span dir="ltr">
					{label && label !== String(page) ? `${label} · ` : ""}
					{page} / {pages}
				</span>
			</button>
			<Dialog
				open={open}
				title={t(words.go)}
				onClose={() => setOpen(false)}
				actions={
					<>
						<Button variant="ghost" onClick={() => setOpen(false)}>
							{t("Cancel")}
						</Button>
						<Button onClick={go} data-testid={`${testId}-jump-go`}>
							{t("Go")}
						</Button>
					</>
				}
			>
				{open && (
					<form
						onSubmit={(e) => {
							e.preventDefault();
							go();
						}}
					>
						<input
							className={s.input}
							// Text, not number: a number field drops digits typed on
							// an Urdu or Arabic keyboard ("۳").
							type="text"
							inputMode="numeric"
							autoComplete="off"
							spellCheck={false}
							value={value}
							onChange={(e) => {
								setValue(e.target.value);
								if (invalid) setInvalid(false);
							}}
							onFocus={(e) => e.currentTarget.select()}
							aria-invalid={invalid || undefined}
							aria-describedby={invalid ? errorId : undefined}
							aria-label={t(words.field, { pages })}
							data-testid={`${testId}-jump-input`}
						/>
						{invalid && (
							<p
								id={errorId}
								role="alert"
								style={{
									color: "var(--danger)",
									fontSize: "13px",
									marginTop: "6px",
								}}
							>
								{t("Use a whole number, 1 or more.")}{" "}
								{t(words.field, { pages })}
							</p>
						)}
					</form>
				)}
			</Dialog>
		</>
	);
}

/** Asks for the password of a protected file (PDF, Office), or of a
 * digital ID. */
export function PasswordDialog({
	open,
	name,
	wrong,
	onSubmit,
	onCancel,
	testId,
	title,
	action,
	allowEmpty = false,
	busy = false,
}: {
	open: boolean;
	name: string;
	/** The last password tried did not open the file. */
	wrong: boolean;
	onSubmit: (password: string) => void;
	onCancel: () => void;
	testId: string;
	/** In place of "Password protected". */
	title?: string;
	/** The button's word, in place of "Open". */
	action?: string;
	/** No password is a password too (some digital IDs have none). */
	allowEmpty?: boolean;
	/** The password is being tried. */
	busy?: boolean;
}) {
	const [password, setPassword] = useState("");
	// A long password typed blind on a phone is easy to get wrong.
	const [shown, setShown] = useState(false);
	const hintId = useId();
	const ready = (allowEmpty || !!password) && !busy;

	useEffect(() => {
		if (!open) {
			setPassword("");
			setShown(false);
		}
	}, [open]);

	const submit = () => {
		if (!ready) return;
		const value = password;
		setPassword("");
		setShown(false);
		onSubmit(value);
	};

	const cancel = () => {
		setPassword("");
		setShown(false);
		onCancel();
	};

	return (
		<Dialog
			open={open}
			title={title ?? t("Password protected")}
			onClose={cancel}
			actions={
				<>
					<Button variant="ghost" onClick={cancel}>
						{t("Cancel")}
					</Button>
					<Button
						onClick={submit}
						disabled={!ready}
						aria-busy={busy || undefined}
						data-testid={`${testId}-unlock`}
					>
						{busy ? t("Opening…") : (action ?? t("Open"))}
					</Button>
				</>
			}
		>
			{open && (
				<form
					onSubmit={(e) => {
						e.preventDefault();
						submit();
					}}
				>
					<p
						id={hintId}
						className={s.passwordHint}
						role={wrong ? "alert" : undefined}
						style={wrong ? { color: "var(--danger)" } : undefined}
					>
						{wrong
							? t("That password didn't work. Try again.")
							: t("Enter the password for “{name}”.", { name })}
					</p>
					<div className={s.passwordField}>
						<input
							className={s.input}
							type={shown ? "text" : "password"}
							autoComplete="off"
							autoCorrect="off"
							autoCapitalize="off"
							spellCheck={false}
							value={password}
							readOnly={busy}
							onChange={(e) => setPassword(e.target.value)}
							aria-invalid={wrong || undefined}
							aria-describedby={hintId}
							aria-label={t("Password")}
							data-testid={`${testId}-password`}
						/>
						<IconButton
							label={shown ? t("Hide password") : t("Show password")}
							aria-pressed={shown}
							onClick={() => setShown((v) => !v)}
							data-testid={`${testId}-password-show`}
						>
							{shown ? <EyeOff size={20} /> : <Eye size={20} />}
						</IconButton>
					</div>
				</form>
			)}
		</Dialog>
	);
}
