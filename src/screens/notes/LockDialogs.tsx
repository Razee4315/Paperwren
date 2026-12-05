import { t } from "@/lib/i18n";
import { MIN_PASSWORD, setNotesPassword } from "@/lib/noteLock";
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
		</Dialog>
	);
}

/** Set the first Notes password: twice, at least MIN_PASSWORD long, and
 * only once the reader has said they know a forgotten one cannot be
 * got back. Notes is unlocked with it when it has been kept. */
export function SetPasswordDialog({
	onDone,
	onClose,
}: {
	onDone: () => void;
	onClose: () => void;
}) {
	const id = useId();
	const [one, setOne] = useState("");
	const [two, setTwo] = useState("");
	const [understood, setUnderstood] = useState(false);
	const [busy, setBusy] = useState(false);
	const running = useRef(false);
	const alive = useAlive();
	const long = one.length >= MIN_PASSWORD;
	const same = one === two;
	const ready = long && same && understood;

	const submit = async () => {
		if (running.current || !ready) return;
		running.current = true;
		setBusy(true);
		try {
			await setNotesPassword(one);
			if (alive.current) onDone();
		} catch {
			if (alive.current) toast(t("Couldn't set the password"));
		} finally {
			running.current = false;
			if (alive.current) setBusy(false);
		}
	};

	return (
		<Dialog
			open
			title={t("Set a Notes password")}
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
			<p className={s.lockText}>
				{t(
					"One password locks every note you choose. Locked notes open together and lock again when you leave Notes.",
				)}
			</p>
			<label className={s.label} htmlFor={`${id}-one`}>
				{t("Password")}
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
		</Dialog>
	);
}
