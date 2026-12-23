"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { createClient } from "@/lib/supabase/client";

type Props = {
  nextPath: string;
};

function getErrorMessage(message: string) {
  if (message === "Invalid login credentials") return "邮箱或密码不正确。";
  if (message.includes("User already registered")) return "该邮箱已注册，请直接登录。";
  return `操作失败：${message}`;
}

export function LoginForm({ nextPath }: Props) {
  const router = useRouter();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const goNext = () => {
    router.replace(nextPath);
    router.refresh();
  };

  const onSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setPending(true);
    setError("");
    setNotice("");

    const supabase = createClient();
    if (mode === "login") {
      const { error: signInError } = await supabase.auth.signInWithPassword({
        email,
        password,
      });
      if (signInError) {
        setError(getErrorMessage(signInError.message));
      } else {
        goNext();
      }
    } else {
      const { data, error: signUpError } = await supabase.auth.signUp({
        email,
        password,
      });
      if (signUpError) {
        setError(getErrorMessage(signUpError.message));
      } else if (data.session) {
        goNext();
      } else {
        setNotice("注册成功。若项目已开启邮箱确认，请先完成确认，再返回登录。");
      }
    }

    setPending(false);
  };

  return (
    <div>
      <div className="grid grid-cols-2 rounded-md bg-surface p-1 text-xs">
        <button
          type="button"
          onClick={() => {
            setMode("login");
            setError("");
            setNotice("");
          }}
          className={`rounded px-3 py-2 ${mode === "login" ? "bg-line text-ink" : "text-inkMuted"}`}
        >
          登录
        </button>
        <button
          type="button"
          onClick={() => {
            setMode("register");
            setError("");
            setNotice("");
          }}
          className={`rounded px-3 py-2 ${mode === "register" ? "bg-line text-ink" : "text-inkMuted"}`}
        >
          注册
        </button>
      </div>

      <form onSubmit={onSubmit} className="mt-6 space-y-4">
        <label className="block">
          <span className="text-xs text-inkMuted">邮箱</span>
          <input
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="you@example.com"
            className="mt-2 w-full rounded-md border border-lineStrong bg-canvas px-3 py-2.5 text-sm text-ink outline-none placeholder:text-inkDim focus:border-amber-400"
          />
        </label>
        <label className="block">
          <span className="text-xs text-inkMuted">密码</span>
          <input
            type="password"
            autoComplete={mode === "login" ? "current-password" : "new-password"}
            required
            minLength={6}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            placeholder="至少 6 位"
            className="mt-2 w-full rounded-md border border-lineStrong bg-canvas px-3 py-2.5 text-sm text-ink outline-none placeholder:text-inkDim focus:border-amber-400"
          />
        </label>

        {error ? <p className="text-xs leading-5 text-red-600 dark:text-red-300">{error}</p> : null}
        {notice ? <p className="text-xs leading-5 text-emerald-600 dark:text-emerald-300">{notice}</p> : null}

        <button
          type="submit"
          disabled={pending}
          className="w-full rounded-md bg-accent px-4 py-2.5 text-sm font-semibold text-onAccent hover:bg-accent/90 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {pending ? "提交中…" : mode === "login" ? "登录并进入工作台" : "注册账号"}
        </button>
      </form>
    </div>
  );
}
