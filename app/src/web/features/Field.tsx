// フォームの欄：ラベル（と横の小さな案内）・入力・その欄のエラー（入力のすぐ下）。エラーは web/form.ts の checkForm（zod）から。
// エラーを出すのは、1 度「送る」を押してから（打っている途中で責めない）。出したあとは打つたびに検査し直して、直れば消える。
// 送るときにだめなら、最初のエラーの欄へフォーカスする（読み上げは aria-describedby でエラー文を読む）。
// 送った先（サーバー）のエラーは FormError（ボタンの上。欄に結びつかないもの）。
import { CircleAlert } from 'lucide-react';
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react';
import type { z } from 'zod';
import { checkForm, type FieldErrors } from '../form';

/** 入力に付ける属性（ラベル・案内・エラーとの結びつき） */
export interface ControlProps {
  readonly id: string;
  readonly 'aria-invalid': true | undefined;
  readonly 'aria-describedby': string | undefined;
}

const describedBy = (...ids: readonly (string | false)[]): string | undefined =>
  ids.filter((x): x is string => x !== false).join(' ') || undefined;

/** 1 つの入力の欄 */
export function Field({
  label,
  hint,
  error,
  className,
  children,
}: {
  readonly label: ReactNode;
  /** ラベルの横の小さな案内（書き方など） */
  readonly hint?: ReactNode;
  readonly error: string | undefined;
  readonly className?: string;
  readonly children: (control: ControlProps) => ReactNode;
}) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  return (
    <div className={className ? `field ${className}` : 'field'} data-invalid={error ? '' : undefined}>
      <div className="field-head">
        <label htmlFor={id}>{label}</label>
        {hint ? (
          <span id={hintId} className="field-hint">
            {hint}
          </span>
        ) : null}
      </div>
      {children({
        id,
        'aria-invalid': error ? true : undefined,
        'aria-describedby': describedBy(hint ? hintId : false, error ? errorId : false),
      })}
      <FieldError id={errorId} error={error} />
    </div>
  );
}

/** 選びの並び（ラジオ・チェック・chip）の欄：fieldset と legend。エラーは並びの下 */
export function FieldGroup({
  legend,
  hint,
  error,
  className,
  children,
}: {
  readonly legend: ReactNode;
  readonly hint?: ReactNode;
  readonly error: string | undefined;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  return (
    <fieldset
      className={className ? `field ${className}` : 'field'}
      data-invalid={error ? '' : undefined}
      aria-describedby={describedBy(hint ? hintId : false, error ? errorId : false)}
    >
      <legend className="field-head">
        {legend}
        {hint ? (
          <span id={hintId} className="field-hint">
            {hint}
          </span>
        ) : null}
      </legend>
      {children}
      <FieldError id={errorId} error={error} />
    </fieldset>
  );
}

function FieldError({ id, error }: { readonly id: string; readonly error: string | undefined }) {
  return error ? (
    <p id={id} className="field-error">
      <CircleAlert className="ic-s" aria-hidden="true" />
      <span>{error}</span>
    </p>
  ) : null;
}

/** 送った先のエラー（欄に結びつかないもの。ボタンの上） */
export function FormError({ error }: { readonly error: string | null }) {
  return error ? (
    <p className="form-error" role="alert">
      <CircleAlert className="ic-s" aria-hidden="true" />
      <span>{error}</span>
    </p>
  ) : null;
}

/**
 * フォームの検査（zod）。`errors` は送ろうとしたあとだけ（それまでは空）。`submit(run)` は検査して、通れば run に検査済みの値を渡す。
 * だめなら最初のエラーの欄へフォーカスする（`ref` をフォームに付ける）
 */
export function useForm<T>(schema: z.ZodType<T>, input: unknown) {
  const ref = useRef<HTMLFormElement>(null);
  const [tried, setTried] = useState(false);
  const [missed, setMissed] = useState(0);
  const checked = checkForm(schema, input);
  const errors: FieldErrors = tried && !checked.ok ? checked.errors : {};
  useEffect(() => {
    if (missed === 0) return;
    ref.current
      ?.querySelector<HTMLElement>('[aria-invalid="true"], [data-invalid] input, [data-invalid] select')
      ?.focus();
  }, [missed]);
  const submit = (run: (value: T) => void) => {
    setTried(true);
    if (checked.ok) run(checked.value);
    else setMissed((n) => n + 1);
  };
  /** form の onSubmit にそのまま渡す形 */
  const onSubmit = (run: (value: T) => void) => (e: FormEvent) => {
    e.preventDefault();
    submit(run);
  };
  return { ref, errors, submit, onSubmit };
}
