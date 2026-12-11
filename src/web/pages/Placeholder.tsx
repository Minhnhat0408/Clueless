import { Link, useParams } from "react-router";

/** Stand-in for screens built by later tasks. */
export function Placeholder({ title, note }: { title: string; note?: string }) {
  const { id } = useParams();
  return (
    <section>
      <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
      {id && <p className="mt-1 break-all text-sm text-muted">{id}</p>}
      <p className="mt-6 rounded-2xl border border-dashed border-line bg-surface px-4 py-6 text-sm text-muted">
        {note ?? "Màn hình này đang được xây dựng."}
      </p>
      <Link to="/" className="mt-4 inline-flex min-h-11 items-center text-sm font-medium text-accent">
        ← Về Hôm nay
      </Link>
    </section>
  );
}

export function NotFound() {
  return <Placeholder title="Không tìm thấy trang" note="Đường dẫn này không tồn tại." />;
}
