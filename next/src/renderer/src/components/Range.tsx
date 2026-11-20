import type { InputHTMLAttributes } from 'react'

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'value' | 'min' | 'max'> & { value: number; min: number; max: number }

/** Ползунок: заливка доходит ровно до центра бегунка (ширина бегунка 20 px учтена). */
export function Range({ value, min, max, style, ...rest }: Props) {
  const f = max > min ? Math.min(1, Math.max(0, (value - min) / (max - min))) : 0
  return <input type="range" value={value} min={min} max={max} style={{ ...style, ['--p' as string]: `calc(10px + (100% - 20px) * ${f})` }} {...rest} />
}
