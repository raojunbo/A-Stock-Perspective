"use client";

import Image from "next/image";
import { useState } from "react";

const CHANNELS = [
  {
    id: "video",
    name: "视频号",
    displayName: "视频号 · 悟道路上的饶先生",
    description: "查看超短复盘、龙头战法与市场观察。",
    action: "关注视频号",
    image: "/images/video-account.jpg",
    alt: "悟道路上的饶先生视频号二维码",
    hint: "微信扫一扫二维码，关注悟道路上的饶先生视频号。",
  },
  {
    id: "official",
    name: "公众号",
    displayName: "公众号 · 北哥猎龙笔记",
    description: "获取复盘工具更新、周期观察与模式讲解。",
    action: "关注公众号",
    image: "/images/official-account.jpg",
    alt: "北哥猎龙笔记微信公众号二维码",
    hint: "微信扫一扫二维码，关注北哥猎龙笔记公众号。",
  },
] as const;

type ChannelId = (typeof CHANNELS)[number]["id"];

export function ContactSection() {
  const [activeChannel, setActiveChannel] = useState<ChannelId | null>(null);
  const active = CHANNELS.find((channel) => channel.id === activeChannel);

  return (
    <section className="mt-12 border-t border-line pt-10">
      <p className="text-xs font-medium text-accent">联系我们</p>
      <h2 className="mt-3 text-2xl font-semibold text-ink">持续关注，一起复盘</h2>
      <p className="mt-3 text-sm leading-7 text-inkMuted">
        如果你想交流超短复盘、龙头战法或工具使用，可以通过以下方式关注我们。
      </p>

      <div className="mt-6 grid gap-4 sm:grid-cols-2">
        {CHANNELS.map((channel) => (
          <article
            key={channel.id}
            className="rounded-xl border border-line bg-surface/30 p-6 text-center"
          >
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-line text-sm font-semibold text-ink">
              {channel.id === "video" ? "视频" : "公众"}
            </div>
            <h3 className="mt-4 text-lg font-semibold text-ink">{channel.name}</h3>
            <p className="mt-2 text-xs leading-6 text-inkMuted">{channel.description}</p>
            <button
              type="button"
              onClick={() => setActiveChannel(channel.id)}
              className="mt-5 rounded-full bg-accent px-5 py-2.5 text-xs font-semibold text-onAccent hover:bg-accent/90"
            >
              {channel.action}
            </button>
          </article>
        ))}
      </div>

      {active ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4"
          onClick={() => setActiveChannel(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`${active.name}二维码`}
            className="relative w-full max-w-xs rounded-2xl border border-lineStrong bg-surface p-7 text-center shadow-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            <button
              type="button"
              aria-label="关闭二维码"
              onClick={() => setActiveChannel(null)}
              className="absolute right-4 top-3 text-xl leading-none text-inkMuted hover:text-ink"
            >
              ×
            </button>
            <h3 className="text-lg font-semibold text-ink">{active.displayName}</h3>
            <Image
              src={active.image}
              alt={active.alt}
              width={768}
              height={1024}
              className="mt-5 h-auto w-full rounded-xl bg-white"
            />
            <p className="mt-5 text-xs leading-6 text-inkMuted">{active.hint}</p>
          </div>
        </div>
      ) : null}
    </section>
  );
}
