import { useId } from 'react';
import type { InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react';

/**
 * `.form`, the two column label/control grid. `Field` emits the label and the control as
 * siblings rather than wrapping them, because the grid places them itself.
 *
 * `next` is the pale yellow highlight the mockup puts on the one control the person is
 * expected to fill right now. Colour is state, so it is a prop and not a class a screen
 * remembers to add.
 */

export function Form({ children }: { children?: ReactNode }) {
  return <div className="form">{children}</div>;
}

export function Field({
  label,
  htmlFor,
  children,
}: {
  label: ReactNode;
  htmlFor?: string;
  children?: ReactNode;
}) {
  return (
    <>
      <label htmlFor={htmlFor}>{label}</label>
      <div>{children}</div>
    </>
  );
}

export interface TexteProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'className'> {
  next?: boolean;
}

export function Texte({ next, ...rest }: TexteProps) {
  return <input type="text" className={next ? 'next' : undefined} {...rest} />;
}

export interface SelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'className'> {
  next?: boolean;
  options: readonly string[];
  vide?: string;
}

export function Select({ next, options, vide, ...rest }: SelectProps) {
  return (
    <select className={next ? 'next' : undefined} {...rest}>
      {vide === undefined ? null : <option value="">{vide}</option>}
      {options.map((o) => (
        <option key={o} value={o}>
          {o}
        </option>
      ))}
    </select>
  );
}

export interface ZoneProps extends Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'className'> {
  next?: boolean;
}

export function Zone({ next, ...rest }: ZoneProps) {
  return <textarea className={next ? 'next' : undefined} {...rest} />;
}

/** `.check`, a single checkbox with its label. `next` highlights it pale yellow. */
export function Check({
  label,
  next,
  ...rest
}: { label: ReactNode; next?: boolean } & Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'type' | 'className'
>) {
  const id = useId();
  return (
    <div className={next ? 'check next' : 'check'}>
      <input id={id} type="checkbox" {...rest} />
      <label htmlFor={id}>{label}</label>
    </div>
  );
}
