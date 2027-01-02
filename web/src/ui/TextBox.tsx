import { Input, type InputProps } from './Input';
import { useManyLines } from './lineBreaks';
import { Textarea } from './Textarea';

export type TextBoxProps = Pick<InputProps, 'id' | 'label' | 'help' | 'error' | 'required' | 'mono' | 'disabled' | 'placeholder' | 'aria-label'> & {
  value: string;
  onChange: (v: string) => void;
};

/**
 * Free text that is usually one line (a description): an Input, and a Textarea while the value holds line
 * breaks, which an Input would drop (lineBreaks.ts). For text meant to have several lines, a Textarea.
 */
export function TextBox({ value, onChange, ...field }: TextBoxProps) {
  return useManyLines(value) ? <Textarea {...field} rows={3} value={value} onChange={onChange} /> : <Input {...field} value={value} onChange={(e) => onChange(e.target.value)} />;
}
