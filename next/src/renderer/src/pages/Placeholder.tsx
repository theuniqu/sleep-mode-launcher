export function Placeholder({ title, note }: { title: string; note: string }) {
  return (
    <>
      <h2 className="title">{title}</h2>
      <div className="empty"><b>В разработке</b><span>{note}</span></div>
    </>
  )
}
