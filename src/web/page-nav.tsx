export function PageNav({
  current,
}: {
  current: "tasks" | "records" | "discussions" | "city";
}) {
  return (
    <nav className="page-nav" aria-label="工作空间页面">
      <a href="/" aria-current={current === "tasks" ? "page" : undefined}>
        任务台
      </a>
      <a
        href="/records"
        aria-current={current === "records" ? "page" : undefined}
      >
        任务记录
      </a>
      <a
        href="/discussions"
        aria-current={current === "discussions" ? "page" : undefined}
      >
        话题讨论
      </a>
      <a href="/city" aria-current={current === "city" ? "page" : undefined}>
        任务城市
      </a>
    </nav>
  );
}
