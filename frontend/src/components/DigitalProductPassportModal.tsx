'use client';

import { useState } from 'react';
import {
  Barcode,
  Check,
  Copy,
  Droplets,
  FileJson,
  Leaf,
  Recycle,
  ShieldCheck,
  Wrench,
  X,
} from 'lucide-react';
import type { DigitalProductPassport } from '@/types/factory';
import { formatDP } from '@/utils/efficiency';

export interface DigitalProductPassportModalProps {
  dpp: DigitalProductPassport | null;
  availableOrders: string[];
  selectedOrderId: string;
  onSelectOrder: (orderId: string) => void;
  mode?: 'inline' | 'modal';
  isOpen?: boolean;
  onClose?: () => void;
}

const BARCODE_WIDTHS = [2, 1, 3, 1, 2, 1, 1, 3, 2, 1, 2, 3, 1, 2, 1, 1, 2, 3, 1, 2, 1, 2];

const BARCODE_BARS = BARCODE_WIDTHS.reduce<{ x: number; width: number }[]>(
  (acc, width) => {
    const prev = acc[acc.length - 1];
    const x = prev ? prev.x + prev.width + 2 : 4;
    acc.push({ x, width });
    return acc;
  },
  [],
);

function Gtin14BarcodeGraphic({ gtin14 }: { gtin14: string }) {
  return (
    <div className="rounded-lg border border-slate-700 bg-white px-4 py-3 text-slate-950">
      <svg
        viewBox="0 0 120 36"
        className="h-10 w-full max-w-[220px]"
        aria-label={`GTIN-14 barcode ${gtin14}`}
      >
        {BARCODE_BARS.map((bar, idx) => (
          <rect
            key={idx}
            x={bar.x}
            y={2}
            width={bar.width}
            height={26}
            fill="#0f172a"
          />
        ))}
      </svg>
      <div className="mt-1 font-mono text-xs font-bold tracking-[0.2em] text-slate-900">
        {gtin14}
      </div>
    </div>
  );
}

export function DigitalProductPassportModal({
  dpp,
  availableOrders,
  selectedOrderId,
  onSelectOrder,
  mode = 'inline',
  isOpen = true,
  onClose,
}: DigitalProductPassportModalProps) {
  const [copied, setCopied] = useState(false);

  if (mode === 'modal' && !isOpen) {
    return null;
  }

  const jsonLdString = dpp ? JSON.stringify(dpp.json_ld, null, 2) : '';

  const handleCopy = async () => {
    if (!jsonLdString || typeof navigator === 'undefined' || !navigator.clipboard) {
      return;
    }
    try {
      await navigator.clipboard.writeText(jsonLdString);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard unavailable in constrained context
    }
  };

  const content = (
    <section
      aria-label="EU ESPR Digital Product Passport"
      data-testid="dpp-panel"
      className="rounded-xl border border-slate-800 bg-slate-900/95 p-5 shadow-2xl"
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-4">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
            <ShieldCheck className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-base font-semibold tracking-wide text-slate-100">
              EU ESPR Digital Product Passport
            </h2>
            <p className="text-xs text-slate-400">
              Verified garment provenance, GTIN-14 serialization, sustainability &amp; D/P telemetry
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <label htmlFor="dpp-order-select" className="sr-only">
            Select Order ID
          </label>
          <select
            id="dpp-order-select"
            value={selectedOrderId}
            onChange={(e) => onSelectOrder(e.target.value)}
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
          >
            {availableOrders.map((order) => (
              <option key={order} value={order}>
                {order}
              </option>
            ))}
          </select>

          {mode === 'modal' && onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Digital Product Passport"
              className="rounded-lg border border-slate-700 bg-slate-950 p-1.5 text-slate-300 hover:border-slate-500 hover:text-white"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {!dpp ? (
        <div className="rounded-lg border border-slate-800 bg-slate-950 p-6 text-center text-xs text-slate-400">
          Loading Digital Product Passport telemetry...
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-5">
            <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-4">
              <div className="mb-3 flex items-center gap-2 text-xs font-semibold tracking-wider text-slate-300 uppercase">
                <Barcode className="h-4 w-4 text-cyan-400" aria-hidden="true" />
                GTIN-14 Serialization &amp; Lot Metadata
              </div>
              <Gtin14BarcodeGraphic gtin14={dpp.gtin_14} />
              <dl className="mt-3 grid grid-cols-2 gap-2 text-xs">
                <div className="rounded border border-slate-800 bg-slate-900/60 p-2">
                  <dt className="text-[11px] text-slate-400">Order ID</dt>
                  <dd className="mt-0.5 font-mono font-semibold text-slate-100">
                    {dpp.order_id}
                  </dd>
                </div>
                <div className="rounded border border-slate-800 bg-slate-900/60 p-2">
                  <dt className="text-[11px] text-slate-400">Serial Number</dt>
                  <dd className="mt-0.5 font-mono font-semibold text-slate-100">
                    {dpp.serial_number}
                  </dd>
                </div>
                <div className="col-span-2 rounded border border-slate-800 bg-slate-900/60 p-2">
                  <dt className="text-[11px] text-slate-400">Product Designation</dt>
                  <dd className="mt-0.5 font-medium text-slate-100">
                    {dpp.product_name}
                  </dd>
                </div>
                <div className="rounded border border-slate-800 bg-slate-900/60 p-2">
                  <dt className="text-[11px] text-slate-400">Batch Lot</dt>
                  <dd className="mt-0.5 font-mono text-slate-200">{dpp.batch_lot}</dd>
                </div>
                <div className="rounded border border-slate-800 bg-slate-900/60 p-2">
                  <dt className="text-[11px] text-slate-400">D/P Quality KPI</dt>
                  <dd className="mt-0.5 font-mono font-semibold text-cyan-300">
                    {formatDP(dpp.quality_kpis.defective_pieces, dpp.quality_kpis.total_pieces)}
                  </dd>
                </div>
              </dl>
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-4">
              <div className="mb-3 text-xs font-semibold tracking-wider text-slate-300 uppercase">
                Sustainability &amp; Circularity Metrics
              </div>
              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-2.5">
                  <div className="flex items-center gap-1.5 text-slate-400">
                    <Leaf className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                    Carbon Footprint
                  </div>
                  <div className="mt-1 font-mono text-sm font-bold text-slate-100">
                    {dpp.sustainability.carbon_footprint_kg_co2e} kg CO2e
                  </div>
                </div>
                <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-2.5">
                  <div className="flex items-center gap-1.5 text-slate-400">
                    <Recycle className="h-3.5 w-3.5 text-cyan-400" aria-hidden="true" />
                    Recycled Content
                  </div>
                  <div className="mt-1 font-mono text-sm font-bold text-slate-100">
                    {dpp.sustainability.recycled_content_pct}%
                  </div>
                </div>
                <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-2.5">
                  <div className="flex items-center gap-1.5 text-slate-400">
                    <Wrench className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                    Repairability
                  </div>
                  <div className="mt-1 font-mono text-sm font-bold text-slate-100">
                    {dpp.sustainability.repairability_score} / 10
                  </div>
                </div>
                <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-2.5">
                  <div className="flex items-center gap-1.5 text-slate-400">
                    <Droplets className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
                    Water Saved
                  </div>
                  <div className="mt-1 font-mono text-sm font-bold text-slate-100">
                    {dpp.sustainability.water_saved_liters} L
                  </div>
                </div>
              </div>
              <div className="mt-2.5 flex items-center justify-between rounded-lg border border-slate-800 bg-slate-900/70 px-3 py-2 text-xs">
                <span className="text-slate-400">First-Pass Yield</span>
                <span className="font-mono font-bold text-emerald-300">
                  {dpp.quality_kpis.first_pass_yield_pct}% ({dpp.quality_kpis.total_pieces - dpp.quality_kpis.defective_pieces}/{dpp.quality_kpis.total_pieces} pcs)
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-col rounded-xl border border-slate-800 bg-slate-950/70 p-4 lg:col-span-7">
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold tracking-wider text-slate-300 uppercase">
                <FileJson className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                JSON-LD Credential Payload (ESPR Schema)
              </div>
              <button
                type="button"
                onClick={() => void handleCopy()}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:border-cyan-400"
              >
                {copied ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    Copy JSON-LD
                  </>
                )}
              </button>
            </div>
            <pre
              data-testid="dpp-json-ld"
              className="max-h-[420px] flex-1 overflow-auto rounded-lg border border-slate-800 bg-slate-950 p-3 font-mono text-[11px] leading-relaxed text-emerald-300"
            >
              {jsonLdString}
            </pre>
          </div>
        </div>
      )}
    </section>
  );

  if (mode === 'modal') {
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Digital Product Passport Modal"
        className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm"
      >
        <div className="max-h-[90vh] w-full max-w-5xl overflow-y-auto">{content}</div>
      </div>
    );
  }

  return content;
}
