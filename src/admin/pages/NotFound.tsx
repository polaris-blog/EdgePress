import { Button } from "@cloudflare/kumo";
import { FileX } from "@phosphor-icons/react";
import { useNavigate } from "react-router-dom";

export default function NotFoundPage() {
  const navigate = useNavigate();
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center text-center">
      <span className="grid h-14 w-14 place-items-center rounded-xl bg-kumo-tint text-kumo-subtle">
        <FileX size={28} />
      </span>
      <h1 className="mt-4 text-xl font-semibold text-kumo-strong">页面不存在</h1>
      <p className="mt-1 text-sm text-kumo-subtle">你访问的后台页面不存在或已被移动。</p>
      <Button variant="primary" className="mt-5" onClick={() => navigate("/")}>
        返回控制台
      </Button>
    </div>
  );
}
