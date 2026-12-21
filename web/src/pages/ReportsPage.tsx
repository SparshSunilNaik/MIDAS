import '../styles/council.css';
import { useState } from 'react';
import { addMonthsToMonth, monthEnd } from '../../../src/core/dates.ts';
import { HBars, LineChart, PairBars } from '../components/Charts.tsx';
import { Money } from '../components/Money.tsx';
import { formatMoney, monthLabel, pct, shortDate, shortMonth } from '../lib/format.ts';
import { openEntry, useStore } from '../lib/store.ts';
import type { MonthFlow } from '../lib/types.ts';
import { useApi } from '../lib/useApi.ts';

interface CategoryTotal {
  accountId: string;
  name: string;
  total: number;
  count: number;
}
interface NetWorthRow {
  month: string;
  assets: number;
  liabilities: number;
  netWorth: number;
}
interface Unusual {
  entryId: string;
  date: string;
  description: string;
  category: string;
  amount: number;
  median: number;
  ratio: number;
}

export function ReportsPage() {
  const auth = useStore((s) => s.auth);
  const cur = auth.spaces.find((s) => s.id === auth.activeSpace)?.baseCurrency ?? 'INR';
  const thisMonth = (auth.today || new Date().toISOString().slice(0, 10)).slice(0, 7);
  const [from, setFrom] = useState(addMonthsToMonth(thisMonth, -11));
  const [to, setTo] = useState(thisMonth);
  const [catType, setCatType] = useState<'expense' | 'income'>('expense');
  const [showAll, setShowAll] = useState(false);
  const valid = from <= to;
  const range = `from=${from}&to=${to}`;
  const flows = useApi<{ flows: MonthFlow[] }>(valid ? `/api/reports/cashflow?${range}` : null, [range]);
  const nw = useApi<{ series: NetWorthRow[] }>(valid ? `/api/reports/networth?${range}` : null, [range]);
  const dFrom = `${from}-01`;
  const dTo = monthEnd(to);
  const cats = useApi<{ categories: CategoryTotal[] }>(
    valid ? `/api/reports/categories?from=${dFrom}&to=${dTo}&type=${catType}` : null,
    [dFrom, dTo, catType],
  );
  const unusual = useApi<{ unusual: Unusual[] }>(
    valid ? `/api/reports/unusual?from=${dFrom}&to=${dTo}` : null,
    [dFrom, dTo],
  );

  const f = flows.data?.flows ?? [];
  const tot = f.reduce(
    (s, x) => ({ income: s.income + x.income, expense: s.expense + x.expense, net: s.net + x.net }),
    { income: 0, expense: 0, net: 0 },
  );
  const totalCat = (cats.data?.categories ?? []).reduce((s, c) => s + c.total, 0);
  const preset = (n: number) => {
    setTo(thisMonth);
    setFrom(addMonthsToMonth(thisMonth, -(n - 1)));
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <span className="eyebrow">Reports</span>
          <h1 className="page-title" style={{ marginTop: 10 }}>
            The <em>numbers</em>, exactly
          </h1>
          <p className="page-sub">
            Cash flow, categories and net worth computed from posted journal lines in integer minor units.
            Transfers between your own accounts never count as income or spending.
          </p>
        </div>
        <div className="row wrap" style={{ gap: 10, alignItems: 'flex-end' }}>
          <fieldset className="seg" style={{ margin: 0, minWidth: 0 }}>
            <legend className="sr-only">Range presets</legend>
            {[3, 6, 12, 24].map((n) => (
              <button
                key={n}
                type="button"
                aria-pressed={from === addMonthsToMonth(thisMonth, -(n - 1)) && to === thisMonth}
                onClick={() => preset(n)}
              >
                {n}M
              </button>
            ))}
          </fieldset>
          <label className="field">
            <span>From</span>
            <input
              className="input"
              type="month"
              value={from}
              max={to}
              onChange={(e) => e.target.value && setFrom(e.target.value)}
              data-testid="report-from"
            />
          </label>
          <label className="field">
            <span>To</span>
            <input
              className="input"
              type="month"
              value={to}
              min={from}
              onChange={(e) => e.target.value && setTo(e.target.value)}
              data-testid="report-to"
            />
          </label>
        </div>
      </div>
      {!valid && (
        <div className="notice coral" role="alert">
          The start month must be on or before the end month.
        </div>
      )}

      <div className="grid g4" style={{ marginBottom: 16 }}>
        <div className="panel figure">
          <span className="eyebrow plain">Income · {f.length} months</span>
          <Money minor={tot.income} currency={cur} className="value" />
        </div>
        <div className="panel figure">
          <span className="eyebrow plain">Spending</span>
          <Money minor={tot.expense} currency={cur} className="value" />
        </div>
        <div className="panel figure">
          <span className="eyebrow plain">Net cash flow</span>
          <Money minor={tot.net} currency={cur} signed tone="auto" className="value" />
        </div>
        <div className="panel figure">
          <span className="eyebrow plain">Savings rate</span>
          <span className="value num">
            {tot.income > 0 ? pct(Math.round((tot.net * 10_000) / tot.income), 1) : '—'}
          </span>
        </div>
      </div>

      <section className="panel" aria-labelledby="cf-h" style={{ marginBottom: 16 }}>
        <div className="panel-head">
          <span className="eyebrow" id="cf-h">
            Cash flow · {monthLabel(from)} – {monthLabel(to)}
          </span>
        </div>
        {f.length > 0 && (
          <PairBars
            title="Monthly income versus spending"
            labels={f.map((x) => shortMonth(x.month))}
            a={{ name: 'Income', color: '#8FE0B6', values: f.map((x) => x.income) }}
            b={{ name: 'Spending', color: '#E8C176', values: f.map((x) => x.expense) }}
            currency={cur}
          />
        )}
        <div className="table-wrap" style={{ marginTop: 16 }}>
          <table className="ledger" data-testid="cashflow-table">
            <thead>
              <tr>
                <th>Month</th>
                <th className="amt">Income</th>
                <th className="amt">Spending</th>
                <th className="amt">Net</th>
                <th className="amt">Savings rate</th>
              </tr>
            </thead>
            <tbody>
              {f.map((x) => (
                <tr key={x.month}>
                  <td>{monthLabel(x.month)}</td>
                  <td className="amt">{formatMoney(x.income, cur)}</td>
                  <td className="amt">{formatMoney(x.expense, cur)}</td>
                  <td className={`amt ${x.net < 0 ? 'neg' : ''}`}>
                    {formatMoney(x.net, cur, { signed: true })}
                  </td>
                  <td className="amt">
                    {x.income > 0 ? pct(Math.round((x.net * 10_000) / x.income), 1) : '—'}
                  </td>
                </tr>
              ))}
              {f.length > 0 && (
                <tr>
                  <td>
                    <strong>Total</strong>
                  </td>
                  <td className="amt">
                    <strong>{formatMoney(tot.income, cur)}</strong>
                  </td>
                  <td className="amt">
                    <strong>{formatMoney(tot.expense, cur)}</strong>
                  </td>
                  <td className="amt">
                    <strong>{formatMoney(tot.net, cur, { signed: true })}</strong>
                  </td>
                  <td className="amt">
                    {tot.income > 0 ? pct(Math.round((tot.net * 10_000) / tot.income), 1) : '—'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <p className="hint" style={{ marginBottom: 0 }}>
          Formulas: income = Σ credits − Σ debits on income accounts · spending = Σ debits − Σ credits on
          expense accounts · net = income − spending · savings rate = net ÷ income. Reversals net out
          automatically. Base currency only ({cur}).
        </p>
      </section>

      <section className="panel" aria-labelledby="nw-h" style={{ marginBottom: 16 }}>
        <div className="panel-head">
          <span className="eyebrow" id="nw-h">
            Net worth · month end, book value
          </span>
        </div>
        {(nw.data?.series ?? []).length > 0 && (
          <LineChart
            title="Month-end net worth, assets and liabilities"
            height={260}
            labels={(nw.data?.series ?? []).map((r) => shortMonth(r.month))}
            currency={cur}
            series={[
              {
                name: 'Net worth',
                color: '#E8C176',
                values: (nw.data?.series ?? []).map((r) => r.netWorth),
                area: true,
              },
              {
                name: 'Assets',
                color: '#74DCEB',
                values: (nw.data?.series ?? []).map((r) => r.assets),
                dashed: true,
              },
              {
                name: 'Liabilities',
                color: '#EF9B9B',
                values: (nw.data?.series ?? []).map((r) => r.liabilities),
                dashed: true,
              },
            ]}
          />
        )}
        <p className="hint" style={{ marginBottom: 0 }}>
          Net worth = Σ asset balances − Σ liability balances at each month end. Book value from the ledger;
          manually tracked portfolio prices are not included here.
        </p>
      </section>
      <section className="panel" aria-labelledby="cat-h">
        <div className="panel-head">
          <span className="eyebrow" id="cat-h">
            By category
          </span>
          <fieldset className="seg" style={{ margin: 0, minWidth: 0 }}>
            <legend className="sr-only">Category type</legend>
            <button type="button" aria-pressed={catType === 'expense'} onClick={() => setCatType('expense')}>
              Spending
            </button>
            <button type="button" aria-pressed={catType === 'income'} onClick={() => setCatType('income')}>
              Income
            </button>
          </fieldset>
        </div>
        {(cats.data?.categories ?? []).length === 0 ? (
          <p className="faint">No {catType} in this range.</p>
        ) : (
          <div className="report-cats">
            <HBars
              currency={cur}
              color={catType === 'expense' ? 'var(--gold)' : 'var(--mint)'}
              items={(cats.data?.categories ?? []).map((c) => ({
                key: c.accountId,
                value: c.total,
                label: (
                  <span>
                    {c.name}{' '}
                    <span className="faint" style={{ fontSize: 11.5 }}>
                      {totalCat > 0 ? pct(Math.round((c.total * 10_000) / totalCat), 1) : ''} · {c.count}{' '}
                      entries
                    </span>
                  </span>
                ),
              }))}
            />
          </div>
        )}
      </section>

      <section className="panel" aria-labelledby="un-h" style={{ marginTop: 16 }}>
        <div className="panel-head">
          <span className="eyebrow" id="un-h">
            Unusual transactions
          </span>
        </div>
        {(unusual.data?.unusual ?? []).length === 0 ? (
          <p className="faint">
            Nothing stands out: no expense line is at least 3× its category's median in this range.
          </p>
        ) : (
          <div className="table-wrap">
            <table className="ledger">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Description</th>
                  <th>Category</th>
                  <th className="amt">Amount</th>
                  <th className="amt">Category median</th>
                  <th className="amt">Ratio</th>
                </tr>
              </thead>
              <tbody>
                {(unusual.data?.unusual ?? []).slice(0, showAll ? undefined : 6).map((u) => (
                  <tr
                    key={`${u.entryId}-${u.category}`}
                    className="clickable"
                    onClick={() => openEntry(u.entryId)}
                    tabIndex={0}
                    onKeyDown={(e) => e.key === 'Enter' && openEntry(u.entryId)}
                  >
                    <td>{shortDate(u.date)}</td>
                    <td>{u.description}</td>
                    <td className="muted">{u.category}</td>
                    <td className="amt">{formatMoney(u.amount, cur)}</td>
                    <td className="amt muted">{formatMoney(u.median, cur)}</td>
                    <td className="amt">
                      <span className="tag amber">▲ {u.ratio}×</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {(unusual.data?.unusual ?? []).length > 6 && (
          <button
            type="button"
            className="btn sm ghost"
            style={{ marginTop: 8 }}
            onClick={() => setShowAll(!showAll)}
          >
            {showAll ? 'Show fewer' : `Show all ${(unusual.data?.unusual ?? []).length}`}
          </button>
        )}
        <p className="hint" style={{ marginBottom: 0 }}>
          Rule: an expense line is flagged when it is at least 3× the median line size in its category
          (categories with ≥ 4 lines; reversed entries excluded). A flag is a prompt to look, not a judgement.
        </p>
      </section>

      <section className="panel" aria-labelledby="ex-h" style={{ marginTop: 16 }}>
        <div className="panel-head">
          <span className="eyebrow" id="ex-h">
            Export & backup
          </span>
        </div>
        <div className="row wrap" style={{ gap: 10 }}>
          <a
            className="btn"
            href={`/api/export/journal.csv?from=${dFrom}&to=${dTo}`}
            download
            data-testid="export-journal-csv"
          >
            Journal CSV ({monthLabel(from)} – {monthLabel(to)})
          </a>
          <a className="btn" href={`/api/export/journal.json?from=${dFrom}&to=${dTo}`} download>
            Journal JSON
          </a>
          <a className="btn" href="/api/export/accounts.csv" download>
            Accounts & balances CSV
          </a>
          <a className="btn primary" href="/api/backup" download data-testid="backup-download">
            Full backup (JSON)
          </a>
        </div>
        <div className="notice" role="note" style={{ marginTop: 12 }}>
          <span>!</span>
          <span>
            These files are <strong>unencrypted</strong> and contain your financial records. Keep them out of shared folders, chat apps and public repositories. For a
            password-protected backup use Settings → Backup → Encrypt.
          </span>
        </div>
        <p className="hint" style={{ marginBottom: 0 }}>
          Text cells that could be
          interpreted as spreadsheet formulas are neutralised. Backups include a checksum and are restored
          into a new space from Settings, never over an existing one.
        </p>
      </section>
    </div>
  );
}
