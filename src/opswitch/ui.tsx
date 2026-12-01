import { createContext, useContext, useId, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import JsonEditor from "@/components/JsonEditor";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { X } from "lucide-react";

export { Button };
export const DarkMode = createContext(false);

export function httpUrl(value: string, label: string, endpoint = false) {
  const input = value.trim();
  let url: URL | undefined;
  try {
    if (/^https?:\/\//i.test(input)) url = new URL(input);
  } catch {
    // Report the field and expected format below.
  }
  if (!url)
    throw new Error(`请输入有效的${label}，以 https:// 或 http:// 开头。`);
  if (url.username || url.password || (endpoint && /[?#]/.test(input))) {
    throw new Error(
      `${label}不能包含内联凭据${endpoint ? "、查询参数或片段" : ""}。`,
    );
  }
  return url;
}

export function EditDialog({
  title,
  description,
  close,
  children,
  alert = false,
}: {
  title: string;
  description?: string;
  close: () => void;
  children: ReactNode;
  alert?: boolean;
}) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent
        zIndex={alert ? "alert" : "base"}
        className="op-edit-dialog"
      >
        <DialogHeader className="op-edit-header">
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription
            className={description ? "op-edit-description" : "sr-only"}
          >
            {description ?? title}
          </DialogDescription>
          <Button
            type="button"
            variant="quiet"
            size="icon"
            className="op-edit-close"
            aria-label="关闭"
            onClick={close}
          >
            <X size={17} />
          </Button>
        </DialogHeader>
        <div className="op-edit-body">{children}</div>
      </DialogContent>
    </Dialog>
  );
}

export function Field({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <label className="op-field">
      <span>{label}</span>
      {children}
    </label>
  );
}

export function Panel({
  title,
  action,
  children,
}: {
  title?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="op-panel">
      {(title || action) && (
        <header>
          <h2>{title}</h2>
          {action}
        </header>
      )}
      {children}
    </section>
  );
}

export function Editor({
  value,
  onChange,
  label,
  raw = false,
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
  raw?: boolean;
}) {
  const id = useId();
  const darkMode = useContext(DarkMode);
  return (
    <div className="op-editor">
      <JsonEditor
        id={id}
        ariaLabel={label}
        value={value}
        darkMode={darkMode}
        onChange={onChange}
        showValidation={!raw}
        height="250px"
      />
    </div>
  );
}

export function ErrorText({ error }: { error: string }) {
  const detail = error.replace(/^(?:TypeError|SyntaxError|Error):\s*/, "");
  const message = /Invalid URL|Failed to construct 'URL'/i.test(detail)
    ? "地址格式有误。请输入以 https:// 或 http:// 开头的完整地址。"
    : error.startsWith("SyntaxError:")
      ? "内容格式有误，请检查 JSON 的引号、括号和逗号。"
      : detail;
  return error ? (
    <p className="op-error" role="alert">
      {message}
    </p>
  ) : null;
}

export function ModelIcon() {
  return (
    <svg
      viewBox="0 0 32 32"
      width="32"
      height="32"
      fill="none"
      aria-hidden="true"
    >
      <rect width="32" height="32" rx="9" fill="#154a3d" />
      <path
        d="M8 11h12m0 0-3-3m3 3-3 3M24 21H12m0 0 3-3m-3 3 3 3"
        stroke="#daf6b5"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
