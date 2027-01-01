import { t, tn } from "@/lib/i18n";
import { MIN_PASSWORD, setNotesPassword } from "@/lib/noteLock";
import {
	type NoteSummary,
	changeNotesPassword,
	forgetNotesPassword,
} from "@/lib/notes";
import { windowCount } from "@/lib/windows";
import { Button, Dialog, toast } from "@/ui";
import {
	type KeyboardEvent,
	type ReactNode,
	useEffect,
	useId,
	useRef,
	useState,
} from "react";
import s from "./Notes.module.css";

/** Enter in a field does what the dialog's main button does. */
const onEnter = (go: () => void) => (e: KeyboardEvent<HTMLInputElement>) => {
	if (e.key === "Enter" && !e.nativeEvent.isComposing) {
		e.preventDefault();
		go();
	}
};

function useAlive() {
	const alive = useRef(true);
	useEffect(() => {
		alive.current = true;
		return () => {
			alive.current = false;
		};
	}, []);
	return alive;
}

/** Ask for a password. `onSubmit` says whether it was right; a wrong one
 * keeps the dialog open and says so. */
export function PasswordDialog({
	title,
	children,
	go,
	wrong: wrongAtFirst = false,
	onSubmit,
	onClose,
	onForgot,
	testId = "notes-unlock",
}: {
	title: string;
	children?: ReactNode;
	/** The main button's words. */
	go: string;
	/** The password given before this one did not work. */
	wrong?: boolean;
	onSubmit: (password: string) => Promise<boolean>;
	onClose: () => void;
	/** The way on for someone who does not know it any more. */
	onForgot?: () => void;
	testId?: string;
}) {
	const id = useId();
	const [password, setPassword] = useState("");
	const [wrong, setWrong] = useState(wrongAtFirst);
	const [busy, setBusy] = useState(false);
	const running = useRef(false);
	const alive = useAlive();

	const submit = async () => {
		if (running.current || !password) return;
		running.current = true;
		setBusy(true);
		try {
			const right = await onSubmit(password);
			if (!alive.current || right) return;
			setWrong(true);
			setPassword("");
		} catch {
			if (alive.current) toast(t("Couldn't read your locked notes"));
		} finally {
			running.current = false;
			if (alive.current) setBusy(false);
		}
	};

	return (
		<Dialog
			open
			title={title}
			onClose={() => !running.current && onClose()}
			testId={testId}
			actions={
				<>
					<Button variant="ghost" disabled={busy} onClick={onClose}>
						{t("Cancel")}
					</Button>
					<Button
						onClick={submit}
						disabled={busy || !password}
						aria-busy={busy || undefined}
						data-testid="notes-password-go"
					>
						{go}
					</Button>
				</>
			}
		>
			{children && <p className={s.lockText}>{children}</p>}
			<label className={s.label} htmlFor={`${id}-password`}>
				{t("Password")}
			</label>
			<input
				id={`${id}-password`}
				className={s.field}
				type="password"
				autoComplete="current-password"
				spellCheck={false}
				value={password}
				readOnly={busy}
				onChange={(e) => {
					setPassword(e.target.value);
					setWrong(false);
				}}
				onKeyDown={onEnter(submit)}
				aria-invalid={wrong || undefined}
				aria-describedby={wrong ? `${id}-wrong` : undefined}
				data-testid="notes-password"
			/>
			{wrong && (
				<p id={`${id}-wrong`} className={s.wrong} role="alert">
					{t("That password didn't work. Try again.")}
				</p>
			)}
			{onForgot && (
				<button
					type="button"
					className={s.forgot}
					disabled={busy}
					onClick={onForgot}
					data-testid="notes-forgot"
				>
					{t("Forgot the password?")}
				</button>
			)}
		</Dialog>
	);
}

/** Set the first Notes password: twice, at least MIN_PASSWORD long, and
 * only once the reader has said they know a forgotten one cannot be
 * got back. Notes is unlocked with it when it has been kept. With
 * `change`, a new one in place of the one they give first. */
export function SetPasswordDialog({
	change = false,
	onDone,
	onClose,
}: {
	change?: boolean;
	onDone: () => void;
	onClose: () => void;
}) {
	const id = useId();
	const [old, setOld] = useState("");
	const [wrong, setWrong] = useState(false);
	const [one, setOne] = useState("");
	const [two, setTwo] = useState("");
	const [understood, setUnderstood] = useState(false);
	const [busy, setBusy] = useState(false);
	const running = useRef(false);
	const alive = useAlive();
	const long = one.length >= MIN_PASSWORD;
	const same = one === two;
	const ready = long && same && (change ? !!old : understood);

	const submit = async () => {
		if (running.current || !ready) return;
		running.current = true;
		setBusy(true);
		try {
			if (!change) await setNotesPassword(one);
			else {
				// A locked note open in another window is written with the old
				// password's key, and could not be saved any more.
				if ((await windowCount()) > 1) {
					toast(t("Close the other Paperwren windows first, then try again."));
					return;
				}
				if (!(await changeNotesPassword(old, one))) {
					if (!alive.current) return;
					setWrong(true);
					setOld("");
					return;
				}
			}
			if (alive.current) onDone();
		} catch {
			if (alive.current)
				toast(
					change
						? t(
								"Couldn't change the password. Your locked notes still open with the old one.",
							)
						: t("Couldn't set the password"),
				);
		} finally {
			running.current = false;
			if (alive.current) setBusy(false);
		}
	};

	return (
		<Dialog
			open
			title={change ? t("Change Notes password") : t("Set a Notes password")}
			onClose={() => !running.current && onClose()}
			testId="notes-set-password"
			actions={
				<>
					<Button variant="ghost" disabled={busy} onClick={onClose}>
						{t("Cancel")}
					</Button>
					<Button
						onClick={submit}
						disabled={busy || !ready}
						aria-busy={busy || undefined}
						data-testid="notes-set-password-go"
					>
						{t("Set password")}
					</Button>
				</>
			}
		>
			{change ? (
				<>
					<label className={s.label} htmlFor={`${id}-old`}>
						{t("The password you have now")}
					</label>
					<input
						id={`${id}-old`}
						className={s.field}
						type="password"
						autoComplete="current-password"
						spellCheck={false}
						value={old}
						readOnly={busy}
						onChange={(e) => {
							setOld(e.target.value);
							setWrong(false);
						}}
						aria-invalid={wrong || undefined}
						aria-describedby={wrong ? `${id}-wrong` : undefined}
						data-testid="notes-old-password"
					/>
					{wrong && (
						<p id={`${id}-wrong`} className={s.wrong} role="alert">
							{t("That password didn't work. Try again.")}
						</p>
					)}
				</>
			) : (
				<p className={s.lockText}>
					{t(
						"One password locks every note you choose. Locked notes open together and lock again when you leave Notes.",
					)}
				</p>
			)}
			<label className={s.label} htmlFor={`${id}-one`}>
				{change ? t("New password") : t("Password")}
			</label>
			<input
				id={`${id}-one`}
				className={s.field}
				type="password"
				autoComplete="new-password"
				spellCheck={false}
				value={one}
				readOnly={busy}
				onChange={(e) => setOne(e.target.value)}
				aria-describedby={`${id}-long`}
				data-testid="notes-new-password"
			/>
			<p id={`${id}-long`} className={s.lockHint}>
				{t("At least 6 characters")}
			</p>
			<label className={s.label} htmlFor={`${id}-two`}>
				{t("The same password again")}
			</label>
			<input
				id={`${id}-two`}
				className={s.field}
				type="password"
				autoComplete="new-password"
				spellCheck={false}
				value={two}
				readOnly={busy}
				onChange={(e) => setTwo(e.target.value)}
				onKeyDown={onEnter(submit)}
				aria-invalid={(!same && !!two) || undefined}
				aria-describedby={!same && two ? `${id}-same` : undefined}
				data-testid="notes-new-password-again"
			/>
			{!same && !!two && (
				<p id={`${id}-same`} className={s.wrong} role="alert">
					{t("The two passwords are not the same")}
				</p>
			)}
			<p className={s.lockWarn}>
				{t(
					"If you forget this password, your locked notes cannot be read again. Paperwren cannot get it back for you.",
				)}
			</p>
			{change ? (
				<p className={s.lockHint}>
					{t("Backups you made before still ask for the old password.")}
				</p>
			) : (
				<>
					<ul className={s.lockList}>
						<li>
							{t(
								"A short password only stops someone who picks up your unlocked device.",
							)}
						</li>
						<li>
							{t("Backups made before a note is locked keep it as plain text.")}
						</li>
					</ul>
					<label className={s.check}>
						<input
							type="checkbox"
							checked={understood}
							disabled={busy}
							onChange={(e) => setUnderstood(e.target.checked)}
							data-testid="notes-password-understood"
						/>
						{t(
							"I understand that a forgotten password means my locked notes are lost.",
						)}
					</label>
				</>
			)}
		</Dialog>
	);
}

/** The only way on from a forgotten password: the locked notes go, and
 * the password with them. Said plainly, with how many. */
export function ForgotPasswordDialog({
	locked,
	onDone,
	onFailed,
	onClose,
}: {
	locked: NoteSummary[];
	onDone: () => void;
	/** Nothing, or not everything, was deleted: read the list again. */
	onFailed?: () => void;
	onClose: () => void;
}) {
	const [busy, setBusy] = useState(false);
	const running = useRef(false);
	const alive = useAlive();
	const n = locked.length;
	const forget = async () => {
		if (running.current) return;
		running.current = true;
		setBusy(true);
		try {
			await forgetNotesPassword(locked);
			toast(
				n
					? t("Locked notes deleted. You can set a new password.")
					: t("Password removed. You can set a new one."),
			);
			if (alive.current) onDone();
		} catch {
			if (!alive.current) return;
			toast(t("Couldn't delete the locked notes. Please try again."));
			onFailed?.();
		} finally {
			running.current = false;
			if (alive.current) setBusy(false);
		}
	};
	return (
		<Dialog
			open
			alert
			title={t("Forgot your Notes password?")}
			onClose={() => !running.current && onClose()}
			testId="notes-forgot-ask"
			actions={
				<>
					<Button variant="ghost" disabled={busy} onClick={onClose}>
						{t("Cancel")}
					</Button>
					<Button
						variant="danger"
						disabled={busy}
						aria-busy={busy || undefined}
						onClick={forget}
						data-testid="notes-forgot-go"
					>
						{n
							? tn(n, "Delete {n} locked note", "Delete {n} locked notes")
							: t("Remove the password")}
					</Button>
				</>
			}
		>
			{n
				? tn(
						n,
						"Without it nobody can read your {n} locked note, not even Paperwren. To start again with a new password, that note is deleted for good. Your other notes stay.",
						"Without it nobody can read your {n} locked notes, not even Paperwren. To start again with a new password, those notes are deleted for good. Your other notes stay.",
					)
				: t("No note is locked now, so nothing is lost. Your notes stay.")}
		</Dialog>
	);
}
