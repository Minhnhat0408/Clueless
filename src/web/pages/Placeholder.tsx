import { useParams } from "react-router";
import { BackLink } from "../components/BackLink";
import { Frog } from "../components/icons";

/** Stand-in for screens built by later tasks. */
export function Placeholder({ title, note }: { title: string; note?: string }) {
  const { id } = useParams();
  return (
    <section>
      <BackLink />
      <h1 className="text-[28px] font-extrabold tracking-[-0.02em]">{title}</h1>
      {id && <p className="mt-1 break-all text-sm text-muted">{id}</p>}
      <div className="slab mt-6 flex items-center gap-4 px-4 py-6 text-sm text-muted">
        <Frog width={46} height={40} className="shrink-0" />
        <p>{note ?? "Màn hình này đang được xây dựng."}</p>
      </div>
    </section>
  );
}

export function NotFound() {
  return <Placeholder title="Không tìm thấy trang" note="Đường dẫn này không tồn tại." />;
}
