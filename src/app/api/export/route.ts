import { NextRequest, NextResponse } from "next/server";
import { getTrades, getCashflows, getGoals, getUserSettings, getAccounts } from "@/lib/db";

export const dynamic = "force-dynamic";

function escHtml(s: string): string {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const format = searchParams.get("format") || "csv";
    const account_id = searchParams.get("account_id") || undefined;
    const monthFilter = searchParams.get("month") || ""; // optional YYYY-MM

    const [allTrades, cashflows, goals, settings, accounts] = await Promise.all([
      getTrades(account_id && account_id !== "ALL" ? { account_id } : undefined),
      getCashflows(),
      getGoals(),
      getUserSettings(),
      getAccounts(),
    ]);

    const trades = monthFilter
      ? allTrades.filter((t) => (t.trade_date || "").startsWith(monthFilter))
      : allTrades;

    const accountMap = new Map(accounts.map((a) => [a.id, a.name]));

    if (format === "tax_csv" || format === "monthly_statement") {
      const monthly = new Map<
        string,
        { trades: number; wins: number; gross: number; fees: number; funding: number; net: number }
      >();
      let totalGross = 0;
      let totalFees = 0;
      let totalFunding = 0;
      let totalNet = 0;
      let totalWins = 0;

      for (const t of trades) {
        const ym = (t.trade_date || "").slice(0, 7) || "Unknown";
        const gross = Number(t.gross_pnl ?? t.pnl ?? 0);
        const fees = Number(t.trading_fee ?? 0);
        const funding = Number(t.funding_fee ?? 0);
        const net = Number(t.pnl ?? 0);
        if (net > 0) totalWins++;
        totalGross += gross;
        totalFees += fees;
        totalFunding += funding;
        totalNet += net;

        const cur = monthly.get(ym) || { trades: 0, wins: 0, gross: 0, fees: 0, funding: 0, net: 0 };
        cur.trades++;
        if (net > 0) cur.wins++;
        cur.gross += gross;
        cur.fees += fees;
        cur.funding += funding;
        cur.net += net;
        monthly.set(ym, cur);
      }

      const sortedMonths = Array.from(monthly.entries()).sort((a, b) => b[0].localeCompare(a[0]));

      if (format === "tax_csv") {
        const headers = [
          "Month",
          "Trades",
          "Wins",
          "Win_Rate_Pct",
          "Gross_PnL_USD",
          "Trading_Fees_USD",
          "Funding_Fees_USD",
          "Net_Taxable_PnL_USD",
        ];
        const rows = sortedMonths.map(([ym, m]) => [
          ym,
          m.trades,
          m.wins,
          m.trades > 0 ? ((m.wins / m.trades) * 100).toFixed(1) : "0.0",
          m.gross.toFixed(2),
          m.fees.toFixed(2),
          m.funding.toFixed(2),
          m.net.toFixed(2),
        ]);
        const csv = [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
        return new NextResponse(csv, {
          headers: {
            "Content-Type": "text/csv; charset=utf-8",
            "Content-Disposition": `attachment; filename="monthly_tax_summary_${monthFilter || "all"}.csv"`,
          },
        });
      }

      const winRate = trades.length > 0 ? ((totalWins / trades.length) * 100).toFixed(1) : "0.0";
      const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Monthly & Tax Trading Statement (${escHtml(monthFilter || "All Months")})</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #0b101b; color: #e2e8f0; margin: 0; padding: 32px; }
    .container { max-width: 980px; margin: 0 auto; background: #111827; border: 1px solid #1e293b; border-radius: 14px; padding: 28px; }
    .header { display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid #1e293b; padding-bottom: 16px; margin-bottom: 20px; }
    h1 { margin: 0; font-size: 20px; color: #fbbf24; }
    .meta { font-size: 12px; color: #94a3b8; margin-top: 4px; }
    .btn { background: #f59e0b; color: #090d16; border: none; padding: 8px 14px; border-radius: 8px; font-weight: 700; cursor: pointer; font-size: 12px; }
    .grid { display: grid; grid-template-columns: repeat(5, 1fr); gap: 12px; margin-bottom: 24px; }
    .card { background: #0f172a; border: 1px solid #1e293b; border-radius: 10px; padding: 12px; }
    .label { font-size: 11px; color: #94a3b8; text-transform: uppercase; }
    .val { font-size: 18px; font-weight: 700; margin-top: 4px; font-family: monospace; }
    .pos { color: #34d399; } .neg { color: #fb7185; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; margin-top: 12px; }
    th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid #1e293b; }
    th { color: #94a3b8; font-weight: 600; background: #0f172a; }
    @media print { body { background: #fff; color: #111; padding: 0; } .container { border: none; background: #fff; } .card, th { background: #f8fafc; color: #111; border-color: #cbd5e1; } td, th { border-color: #cbd5e1; } .btn { display: none; } h1 { color: #111; } }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <div>
        <h1>Trading & Tax Performance Statement</h1>
        <div class="meta">Period: ${escHtml(monthFilter || "All Recorded Months")} · Generated ${new Date().toISOString().slice(0, 10)}</div>
      </div>
      <button class="btn" onclick="window.print()">Print / Save PDF</button>
    </div>
    <div class="grid">
      <div class="card"><div class="label">Total Trades</div><div class="val">${trades.length}</div></div>
      <div class="card"><div class="label">Win Rate</div><div class="val">${winRate}%</div></div>
      <div class="card"><div class="label">Gross PnL</div><div class="val ${totalGross >= 0 ? "pos" : "neg"}">$${totalGross.toFixed(2)}</div></div>
      <div class="card"><div class="label">Fees + Funding</div><div class="val neg">-$${(Math.abs(totalFees) + Math.abs(totalFunding)).toFixed(2)}</div></div>
      <div class="card"><div class="label">Net Taxable PnL</div><div class="val ${totalNet >= 0 ? "pos" : "neg"}">$${totalNet.toFixed(2)}</div></div>
    </div>
    <h2 style="font-size:14px;color:#cbd5e1;margin:0 0 8px;">Monthly Breakdown</h2>
    <table>
      <thead><tr><th>Month</th><th>Trades</th><th>Wins</th><th>Win Rate</th><th>Gross PnL</th><th>Trading Fees</th><th>Funding</th><th>Net PnL</th></tr></thead>
      <tbody>
        ${sortedMonths
          .map(
            ([ym, m]) => `<tr>
          <td>${escHtml(ym)}</td>
          <td>${m.trades}</td>
          <td>${m.wins}</td>
          <td>${m.trades > 0 ? ((m.wins / m.trades) * 100).toFixed(1) : "0.0"}%</td>
          <td class="${m.gross >= 0 ? "pos" : "neg"}">$${m.gross.toFixed(2)}</td>
          <td>$${m.fees.toFixed(2)}</td>
          <td>$${m.funding.toFixed(2)}</td>
          <td class="${m.net >= 0 ? "pos" : "neg"}"><strong>$${m.net.toFixed(2)}</strong></td>
        </tr>`
          )
          .join("")}
      </tbody>
    </table>
    <h2 style="font-size:14px;color:#cbd5e1;margin:24px 0 8px;">Itemized Trade Ledger (Latest 100)</h2>
    <table>
      <thead><tr><th>Date</th><th>Account</th><th>Symbol</th><th>Side</th><th>Strategy</th><th>Gross</th><th>Fees</th><th>Net PnL</th></tr></thead>
      <tbody>
        ${trades
          .slice(0, 100)
          .map(
            (t) => `<tr>
          <td>${escHtml((t.trade_date || "").slice(0, 10))}</td>
          <td>${escHtml(accountMap.get(t.account_id || "acc_default") || "Main")}</td>
          <td>${escHtml(t.symbol)}</td>
          <td>${escHtml(t.direction || "LONG")}</td>
          <td>${escHtml(t.strategy || "-")}</td>
          <td>$${Number(t.gross_pnl ?? t.pnl ?? 0).toFixed(2)}</td>
          <td>$${(Number(t.trading_fee ?? 0) + Number(t.funding_fee ?? 0)).toFixed(2)}</td>
          <td class="${Number(t.pnl) >= 0 ? "pos" : "neg"}">$${Number(t.pnl).toFixed(2)}</td>
        </tr>`
          )
          .join("")}
      </tbody>
    </table>
  </div>
</body>
</html>`;

      return new NextResponse(html, {
        headers: {
          "Content-Type": "text/html; charset=utf-8",
        },
      });
    }

    if (format === "json") {
      const backupData = {
        exported_at: new Date().toISOString(),
        settings,
        accounts,
        trades,
        cashflows,
        goals,
      };

      return new NextResponse(JSON.stringify(backupData, null, 2), {
        headers: {
          "Content-Type": "application/json",
          "Content-Disposition": `attachment; filename="trading_journal_backup_${new Date().toISOString().split("T")[0]}.json"`,
        },
      });
    }

    const headers = [
      "ID",
      "Account",
      "Date",
      "Exchange",
      "Symbol",
      "Market",
      "Direction",
      "Status",
      "Gross_PnL_USD",
      "Trading_Fee_USD",
      "Funding_Fee_USD",
      "Net_PnL_USD",
      "Entry_Price",
      "Exit_Price",
      "Quantity_Lot",
      "Strategy",
      "Signal_Provider",
      "Reason_Entry",
      "Reason_Outcome",
      "Exchange_Position_ID",
    ];

    const rows = trades.map((t) => [
      t.id,
      `"${(accountMap.get(t.account_id || "acc_default") || "Main Account").replace(/"/g, '""')}"`,
      t.trade_date ? t.trade_date.split("T")[0] : "",
      t.exchange || "MANUAL",
      t.symbol,
      t.market || "CRYPTO",
      t.direction || "LONG",
      t.status,
      t.gross_pnl ?? t.pnl,
      t.trading_fee ?? 0,
      t.funding_fee ?? 0,
      t.pnl,
      t.entry_price ?? "",
      t.exit_price ?? "",
      t.quantity ?? 1,
      `"${(t.strategy || "").replace(/"/g, '""')}"`,
      `"${(t.signal_provider || "Self").replace(/"/g, '""')}"`,
      `"${(t.reason_entry || "").replace(/"/g, '""')}"`,
      `"${(t.reason_outcome || "").replace(/"/g, '""')}"`,
      t.exchange_trade_id || "",
    ]);

    const csvContent = [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");

    return new NextResponse(csvContent, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="positions_export_${new Date().toISOString().split("T")[0]}.csv"`,
      },
    });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
