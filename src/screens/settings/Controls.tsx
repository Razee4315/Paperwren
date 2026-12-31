import type { ReactNode } from "react";
import s from "./Settings.module.css";

export function Segmented<T extends string | number>({
	label,
	hint,
	value,
	options,
	onChange,
	testId,
}: {
	label: string;
	/** A line under the label: what the choice on show does. */
	hint?: string;
	value: T;
	options: Array<[T, string]>;
	onChange: (v: T) => void;
	testId?: string;
}) {
	return (
		<div className={s.field}>
			<span className={s.label} id={`${testId}-label`}>
				{label}
			</span>
			{hint && (
				<span className={s.fieldHint} data-testid={`${testId}-hint`}>
					{hint}
				</span>
			)}
			<div
				className={s.segmented}
				data-four={options.length === 4 ? "" : undefined}
				role="radiogroup"
				aria-labelledby={`${testId}-label`}
			>
				{options.map(([v, text]) => (
					<button
						type="button"
						key={String(v)}
						// biome-ignore lint/a11y/useSemanticElements: segmented control styled as buttons, ARIA radio semantics
						role="radio"
						aria-checked={v === value}
						className={s.segment}
						onClick={() => onChange(v)}
						data-testid={`${testId}-${v}`}
					>
						{text}
					</button>
				))}
			</div>
		</div>
	);
}

export function Group({
	icon,
	children,
}: {
	icon: ReactNode;
	children: ReactNode;
}) {
	return (
		<h2 className={s.group}>
			<span className={s.groupIcon}>{icon}</span>
			{children}
		</h2>
	);
}
