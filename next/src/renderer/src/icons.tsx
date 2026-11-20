const PATHS = {
  home: 'M12 3l9 8h-2.5v9h-5v-6h-3v6h-5v-9H3z',
  grid: 'M4 5h6v6H4zm10 0h6v6h-6zM4 13h6v6H4zm10 0h6v6h-6z',
  cube: 'M12 3l8 4.5v9L12 21l-8-4.5v-9z',
  camera: 'M9 4L7.6 6H5a2 2 0 00-2 2v10a2 2 0 002 2h14a2 2 0 002-2V8a2 2 0 00-2-2h-2.6L15 4zm3 5a4 4 0 110 8 4 4 0 010-8zm0 2a2 2 0 100 4 2 2 0 000-4z',
  star: 'M12 3l2.8 5.9 6.2.8-4.6 4.3 1.2 6.3L12 17.3 6.4 20.3l1.2-6.3L3 9.7l6.2-.8z',
  gear: 'M12 8.5a3.5 3.5 0 100 7 3.5 3.5 0 000-7zM10.6 2h2.8l.5 2.6 1.9.8 2.2-1.5 2 2-1.5 2.2.8 1.9 2.5.5v2.8l-2.5.5-.8 1.9 1.5 2.2-2 2-2.2-1.5-1.9.8-.5 2.6h-2.8l-.5-2.6-1.9-.8-2.2 1.5-2-2 1.5-2.2-.8-1.9L2 13.4v-2.8l2.5-.5.8-1.9L3.8 6l2-2 2.2 1.5 1.9-.8z',
  search: 'M10 4a6 6 0 104.5 10l4.3 4.3 1.4-1.4-4.3-4.3A6 6 0 0010 4zm0 2a4 4 0 110 8 4 4 0 010-8z',
  plus: 'M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6z',
  play: 'M8 5.5v13l11-6.5z',
  trash: 'M6 7h12l-1 13H7zM9 3h6l1 2H8z'
} as const

export type IconName = keyof typeof PATHS
export function Icon({ name, className }: { name: IconName; className?: string }) {
  return <svg viewBox="0 0 24 24" className={className}><path fillRule="evenodd" d={PATHS[name]} /></svg>
}
