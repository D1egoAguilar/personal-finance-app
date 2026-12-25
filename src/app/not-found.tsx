import Link from "next/link";

export default function NotFound() {
  return (
    <div className="py-20 text-center">
      <h1 className="text-xl font-semibold">No encontrado</h1>
      <p className="mt-2 text-sm text-muted">El elemento no existe o fue eliminado.</p>
      <Link href="/" className="btn-ghost mt-6">Ir al dashboard</Link>
    </div>
  );
}
