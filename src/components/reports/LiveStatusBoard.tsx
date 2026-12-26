"use client";
import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";

// Agent Ranking — Live Status Board (RoyalVeda-style, Ravi ke extra columns:
// Kul Orders + Average Price). Rank Total (Online+COD) descending se hoti hai.

const rs = (n: number) => "₹" + Math.round(Number(n || 0)).toLocaleString("en-IN");
const KEYCAP = ["1️⃣", "2️⃣", "3️⃣", "4️⃣", "5️⃣", "6️⃣", "7️⃣", "8️⃣", "9️⃣", "🔟"];
const MEDAL = ["🥇", "🥈", "🥉"];
const ROW_TINT = ["#fef9c3", "#f1f5f9", "#ffedd5"];

function istToday() { return new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10); }
function shift(day: string, n: number) {
  const x = new Date(day + "T00:00:00Z");
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
}

// Rank band ke hisaab se Hindi performance line (apni lines, har band me kuch options).
function performanceLine(rank: number, totalAgents: number): string {
  const top = [
    "💪 Sabse aage, koi paas bhi nahi — aise hi chalao!",
    "🔥 Number 1 ki kursi pakki lagti hai aaj!",
    "🏆 Aaj ka din tumhara hai, rukna mat!",
  ];
  const upper = [
    "🚀 Top ke bilkul paas ho, ek dhakka aur!",
    "💥 Badhiya ja rahe ho, upar wala dikh raha hai!",
    "⚡ Speed pakdi hui hai, bas chhodna mat!",
  ];
  const middle = [
    "😄 Beech me atke ho, thoda zor lagao to upar jaoge!",
    "📞 Kuch call aur, ranking badal jayegi!",
    "🎯 Upar wale se zyada door nahi ho, koshish karo!",
  ];
  const lower = [
    "🐢 Thoda slow chal raha hai, gear badlo bhai!",
    "⏰ Din nikal raha hai, ab jaag jao!",
    "📉 Neeche ho, par ek achha order sab badal dega!",
  ];
  const bottom = [
    "🚨 Sabse peeche ho, ab to kuch karo!",
    "😴 So rahe ho kya? Ranking hila do aaj!",
    "🔁 Comeback ka time hai, shuru ho jao!",
  ];
  let pool = middle;
  if (rank === 1) pool = top;
  else if (rank <= 3) pool = upper;
  else if (totalAgents > 0 && rank > totalAgents - 3) pool = bottom;
  else if (totalAgents > 0 && rank > totalAgents * 0.66) pool = lower;
  else if (totalAgents > 0 && rank <= totalAgents * 0.33) pool = upper;
  return pool[(rank - 1) % pool.length];
}

function RankTable({ title, subtitle, statuses, data, headerGrad, headerDark }: {
  title: string; subtitle: string; statuses: string[]; data: any;
  headerGrad: string; headerDark?: boolean;
}) {
  const rows: any[] = data?.rows || [];
  const kul = data?.kul;
  const colCount = statuses.length + 7; // Agent, Performance, statuses..., Kul Orders, Online, COD, Total, Average
  return (
    <div className="card p-4 mb-4">
      <h2 className="font-bold text-gray-900 text-base">{title}</h2>
      <p className="text-xs text-gray-500 mb-3">{subtitle}</p>
      <div className="overflow-x-auto">
        <table className="text-sm w-full min-w-[980px]">
          <thead>
            <tr style={{ background: headerGrad, color: headerDark ? "#1f2937" : "#fff" }}>
              <th className="px-2 py-2 text-left rounded-tl-lg">Agent</th>
              <th className="px-2 py-2 text-left">Performance</th>
              {statuses.map((s) => (
                <th key={s} className="px-2 py-2 text-right whitespace-nowrap">{s}</th>
              ))}
              <th className="px-2 py-2 text-right whitespace-nowrap">Kul Orders</th>
              <th className="px-2 py-2 text-right">Online</th>
              <th className="px-2 py-2 text-right">COD</th>
              <th className="px-2 py-2 text-right">Total</th>
              <th className="px-2 py-2 text-right whitespace-nowrap rounded-tr-lg">Average Price</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r: any, i: number) => {
              const rank = i + 1;
              const above = i > 0 ? rows[i - 1] : null;
              const gap = above ? Math.round(above.total - r.total) : 0;
              const orderGap = above ? above.orders - r.orders : 0;
              const bg = rank <= 3 ? ROW_TINT[rank - 1] : i % 2 ? "#f8fafc" : "#ffffff";
              return (
                <tr key={(r.agentId ?? "none") + "-" + rank} className="border-t border-gray-100" style={{ background: bg }}>
                  <td className="px-2 py-2 whitespace-nowrap">
                    <span className="mr-1" title={"Rank " + rank + " / " + rows.length}>
                      {rank <= 10 ? KEYCAP[rank - 1] : <span className="text-gray-400 font-semibold">#{rank}</span>}
                      {rank <= 3 ? " " + MEDAL[rank - 1] : ""}
                    </span>
                    {r.agentId ? (
                      <Link href={"/orders?leadOwner=" + r.agentId + "&chip=all"} className={"text-indigo-700 hover:underline " + (rank <= 3 ? "font-extrabold" : "font-semibold")} title={r.agent + " ke " + r.orders + " order kholein"}>
                        {r.agent}
                      </Link>
                    ) : (
                      <span className="font-semibold text-gray-500">{r.agent}</span>
                    )}
                  </td>
                  <td className="px-2 py-2 min-w-[240px]">
                    <div className="text-xs text-gray-700">{performanceLine(rank, rows.length)}</div>
                    {above && (
                      <div className="flex flex-wrap gap-1 mt-1">
                        <span className="text-[10px] px-1.5 py-0.5 rounded-full font-semibold bg-indigo-100 text-indigo-700">
                          🎯 {above.agent} — {rs(gap)}{orderGap > 0 ? " · " + orderGap + " ऑर्डर" : ""}
                        </span>
                        {gap <= 1500 && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded-full font-semibold bg-red-100 text-red-700">⚔️ कांटे की टक्कर</span>
                        )}
                      </div>
                    )}
                  </td>
                  {statuses.map((s) => (
                    <td key={s} className={"px-2 py-2 text-right " + (r.counts[s] ? "font-semibold text-blue-700" : "text-gray-300")}>
                      {r.counts[s] || 0}
                    </td>
                  ))}
                  <td className="px-2 py-2 text-right font-extrabold text-gray-900">{r.orders}</td>
                  <td className="px-2 py-2 text-right font-semibold text-emerald-600">{r.online ? rs(r.online) : "-"}</td>
                  <td className="px-2 py-2 text-right font-semibold text-amber-700">{r.cod ? rs(r.cod) : "-"}</td>
                  <td className="px-2 py-2 text-right font-extrabold text-gray-900">{rs(r.total)}</td>
                  <td className="px-2 py-2 text-right font-semibold text-purple-700">{rs(r.average)}</td>
                </tr>
              );
            })}
            {rows.length === 0 && (
              <tr><td colSpan={colCount} className="py-6 text-center text-gray-400">Is period me koi order nahi</td></tr>
            )}
          </tbody>
          {kul && rows.length > 0 && (
            <tfoot>
              <tr className="border-t-2 border-gray-300 bg-gray-50 font-extrabold text-gray-900">
                <td className="px-2 py-2" colSpan={2}>KUL</td>
                {statuses.map((s) => (
                  <td key={s} className="px-2 py-2 text-right">{kul.counts[s] || 0}</td>
                ))}
                <td className="px-2 py-2 text-right">{kul.orders}</td>
                <td className="px-2 py-2 text-right text-emerald-600">{rs(kul.online)}</td>
                <td className="px-2 py-2 text-right text-amber-700">{rs(kul.cod)}</td>
                <td className="px-2 py-2 text-right">{rs(kul.total)}</td>
                <td className="px-2 py-2 text-right text-purple-700">{rs(kul.average)}</td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  );
}

// Fresh/Recycle baant ka suggestion — ye section API se sirf Super Admin /
// Manager (Admin) ko aata hai; agent ke response me allocation hota hi nahi,
// isliye agent ko ye dikhta hi nahi (Ravi ka niyam, 26 Dec 2026).
function AllocationSection({ allocation, from, to }: { allocation: any; from: string; to: string }) {
  const rows: any[] = allocation?.rows || [];
  const bandChip: Record<string, string> = {
    top: "bg-yellow-100 text-yellow-800",
    middle: "bg-blue-100 text-blue-700",
    bottom: "bg-red-100 text-red-700",
  };
  return (
    <div className="card p-4 mb-4" style={{ border: "2px dashed #f59e0b" }}>
      <h2 className="font-bold text-gray-900 text-base">🎯 Fresh / Recycle Baant — sirf Admin/Manager ke liye</h2>
      <p className="text-xs text-gray-500 mb-1">
        Ye suggestion upar chune hue period ({from} se {to}) ki <b>Pipeline ranking</b> par based hai.
        Fresh = nayi garam lead, Recycle = purani convert-na-hui lead (callback / hold / re-attempt).
        Upar wale (Top 3) ko 70% Fresh, beech walo ko 50–50, neeche walo ko 70% Recycle do.
        {allocation?.totalAgents > 0 && allocation.totalAgents <= 3
          ? " Kul agent 3 ya kam hain, isliye sab Top band me hain."
          : ""}
      </p>
      <p className="text-[11px] text-amber-700 font-semibold mb-3">🔒 Ye hissa agent ko nahi dikhta — sirf Admin, Super Admin aur Manager ko dikhta hai.</p>
      {rows.length === 0 ? (
        <div className="py-6 text-center text-gray-400 text-sm">
          Is period me ranking ka data nahi hai — order bante hi kis agent ko kitni Fresh / Recycle deni hai, suggestion yahan aa jayega.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="text-sm w-full min-w-[760px]">
            <thead>
              <tr style={{ background: "linear-gradient(135deg,#92400e,#d97706)", color: "#fff" }}>
                <th className="px-2 py-2 text-left rounded-tl-lg">Rank</th>
                <th className="px-2 py-2 text-left">Agent</th>
                <th className="px-2 py-2 text-left">Band</th>
                <th className="px-2 py-2 text-right">Fresh %</th>
                <th className="px-2 py-2 text-right">Recycle %</th>
                <th className="px-2 py-2 text-left rounded-tr-lg">Har 10 lead me</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r: any) => (
                <tr key={r.agentId + "-" + r.rank} className="border-t border-gray-100">
                  <td className="px-2 py-2 whitespace-nowrap">
                    {r.rank <= 10 ? KEYCAP[r.rank - 1] : <span className="text-gray-400 font-semibold">#{r.rank}</span>}
                    {r.rank <= 3 ? " " + MEDAL[r.rank - 1] : ""}
                  </td>
                  <td className="px-2 py-2 font-semibold text-gray-900 whitespace-nowrap">{r.agent}</td>
                  <td className="px-2 py-2 whitespace-nowrap">
                    <span className={"text-[11px] px-2 py-0.5 rounded-full font-bold " + (bandChip[r.band] || "bg-gray-100 text-gray-700")}>{r.bandLabel}</span>
                  </td>
                  <td className="px-2 py-2 text-right font-extrabold text-emerald-600">{r.freshPercent}%</td>
                  <td className="px-2 py-2 text-right font-extrabold text-amber-700">{r.recyclePercent}%</td>
                  <td className="px-2 py-2 text-gray-700 whitespace-nowrap">{r.freshPer10} Fresh, {r.recyclePer10} Recycle</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export default function LiveStatusBoard() {
  const today = istToday();
  const [preset, setPreset] = useState<"aaj" | "kal" | "custom">("aaj");
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);

  const qs = "from=" + from + "&to=" + to;
  const { data, isLoading, isFetching, refetch } = useQuery({
    queryKey: ["reports-ranking", qs],
    queryFn: () => api.get("/api/reports/ranking?" + qs),
    refetchInterval: 60000,
  });

  function pick(p: "aaj" | "kal") {
    setPreset(p);
    const d = p === "aaj" ? today : shift(today, -1);
    setFrom(d); setTo(d);
  }

  const pipe = data?.pipeline;
  const del = data?.delivered;
  const pipeSplit = (data?.pipelineStatuses || [])
    .map((s: string) => s + " " + (pipe?.kul?.counts?.[s] || 0)).join(" · ");
  const delSplit = (data?.deliveredStatuses || [])
    .map((s: string) => s + " " + (del?.kul?.counts?.[s] || 0)).join(" · ");

  const cards: { label: string; value: string; sub: string; grad: string }[] = [
    { label: "📦 PIPELINE ORDERS", value: String(pipe?.kul?.orders ?? 0), sub: pipeSplit, grad: "linear-gradient(135deg,#4f46e5,#7c3aed)" },
    { label: "💰 PIPELINE PAISA", value: rs(pipe?.kul?.total ?? 0), sub: "Online " + rs(pipe?.kul?.online ?? 0) + " · COD " + rs(pipe?.kul?.cod ?? 0) + " · Average " + rs(pipe?.kul?.average ?? 0), grad: "linear-gradient(135deg,#2563eb,#06b6d4)" },
    { label: "🏆 DELIVERED ORDERS", value: String(del?.kul?.orders ?? 0), sub: delSplit, grad: "linear-gradient(135deg,#d97706,#f59e0b)" },
    { label: "💵 DELIVERED PAISA", value: rs(del?.kul?.total ?? 0), sub: "Online " + rs(del?.kul?.online ?? 0) + " · COD " + rs(del?.kul?.cod ?? 0) + " · Average " + rs(del?.kul?.average ?? 0), grad: "linear-gradient(135deg,#15803d,#16a34a)" },
  ];

  return (
    <div className="mb-6">
      <div className="flex flex-wrap items-center gap-2 mb-1">
        <h2 className="text-xl font-extrabold text-gray-900">📡 Live Status Board — Agent Ranking</h2>
        {isFetching && <span className="text-xs text-gray-400">taaza ho raha hai...</span>}
      </div>
      <p className="text-xs text-gray-500 mb-3">
        Pipeline order us din count hota hai jis din GPO hua, Delivered us din jis din deliver hua.
        Rank Total (Online + COD) se hoti hai. Agent ke naam par click karne se uske order khulenge.
      </p>

      <div className="card p-3 mb-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex gap-2">
            <button onClick={() => pick("aaj")} className={"px-4 py-2 rounded-full text-sm font-bold transition " + (preset === "aaj" ? "text-white shadow" : "bg-gray-100 text-gray-600 hover:bg-gray-200")} style={preset === "aaj" ? { background: "linear-gradient(135deg,#16a34a,#15803d)" } : undefined}>Aaj</button>
            <button onClick={() => pick("kal")} className={"px-4 py-2 rounded-full text-sm font-bold transition " + (preset === "kal" ? "text-white shadow" : "bg-gray-100 text-gray-600 hover:bg-gray-200")} style={preset === "kal" ? { background: "linear-gradient(135deg,#16a34a,#15803d)" } : undefined}>Kal</button>
          </div>
          <div><label className="label">From</label><input type="date" className="input" value={from} onChange={(e) => { setFrom(e.target.value); setPreset("custom"); }} /></div>
          <div className="text-gray-400 pb-2 text-sm font-semibold">se</div>
          <div><label className="label">To</label><input type="date" className="input" value={to} onChange={(e) => { setTo(e.target.value); setPreset("custom"); }} /></div>
          <button onClick={() => refetch()} className="px-4 py-2 rounded-full text-sm font-bold text-white shadow hover:brightness-110" style={{ background: "linear-gradient(135deg,#1b7a43,#14532d)" }}>🔄 Taaza karein</button>
        </div>
      </div>

      {isLoading && <div className="text-gray-400 text-sm py-6 text-center">Ranking load ho rahi hai...</div>}

      {data && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
            {cards.map((c) => (
              <div key={c.label} className="rounded-xl p-4 text-white shadow-md" style={{ background: c.grad }}>
                <div className="text-xs font-bold opacity-90">{c.label}</div>
                <div className="text-2xl font-extrabold mt-1 leading-tight">{c.value}</div>
                <div className="text-[11px] opacity-90 mt-0.5">{c.sub}</div>
              </div>
            ))}
          </div>

          <RankTable
            title="📦 Pipeline — Total paisa ke hisaab se live rank, Top 3 ko medal"
            subtitle={(pipe?.rows?.length || 0) + " agent ranked · GPO wale din ke hisaab se"}
            statuses={data.pipelineStatuses}
            data={pipe}
            headerGrad="linear-gradient(135deg,#4f46e5,#7c3aed)"
          />
          <RankTable
            title="🏆 Delivered — Delivered Total ke hisaab se live rank, Top 3 ko medal (Pipeline se alag)"
            subtitle={(del?.rows?.length || 0) + " agent ranked · delivery wale din ke hisaab se"}
            statuses={data.deliveredStatuses}
            data={del}
            headerGrad="linear-gradient(135deg,#f59e0b,#fbbf24)"
            headerDark
          />
          {data.allocation && (
            <AllocationSection allocation={data.allocation} from={data.from} to={data.to} />
          )}
        </>
      )}
    </div>
  );
}
