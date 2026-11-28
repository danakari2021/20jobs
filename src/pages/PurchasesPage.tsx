import { useMemo, useState } from 'react';
import { apiGet, apiPost, ApiError } from '../api/client';
import { useLoader } from '../hooks/useLoader';
import { useI18n } from '../i18n';
import { useApp } from '../state/AppContext';
import type { Product, PurchaseReceipt } from '../types';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  Modal,
  Money,
  PageHeader,
  Select,
  Spinner,
} from '../components/ui';

interface LineDraft {
  productId: string;
  qty: string;
  unitCost: string;
}

const EMPTY_LINE: LineDraft = { productId: '', qty: '1', unitCost: '' };

export function PurchasesPage() {
  const { tenant, branches, can, toast } = useApp();
  const { t, intlLocale } = useI18n();
  const currency = tenant?.baseCurrency ?? 'USD';
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({
    supplierId: '',
    warehouseId: '',
    currency,
    paidAmount: '',
    method: 'cash',
    dueDate: '',
    note: '',
  });
  const [lines, setLines] = useState<LineDraft[]>([{ ...EMPTY_LINE }]);

  const warehouses = useMemo(
    () => branches.flatMap((branch) => branch.warehouses.map((warehouse) => ({ ...warehouse, branchName: branch.name }))),
    [branches],
  );

  const { data, loading, reload } = useLoader(
    () => apiGet<{ items: PurchaseReceipt[] }>('/purchases?limit=100'),
    [tenant?.id],
  );
  const { data: suppliers } = useLoader(
    () => (can('suppliers:read') ? apiGet<{ items: Array<{ id: string; name: string }> }>('/suppliers') : Promise.resolve(null)),
    [tenant?.id],
  );
  const { data: products } = useLoader(
    () => apiGet<{ items: Product[] }>('/products?pageSize=400'),
    [tenant?.id],
  );

  const formatDate = (value: string) => new Intl.DateTimeFormat(intlLocale, { dateStyle: 'short' }).format(new Date(value));

  function resetForm() {
    setForm({
      supplierId: suppliers?.items[0]?.id ?? '',
      warehouseId: warehouses[0]?.id ?? '',
      currency,
      paidAmount: '',
      method: 'cash',
      dueDate: '',
      note: '',
    });
    setLines([{ ...EMPTY_LINE }]);
    setError(null);
  }

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await apiPost('/purchases', {
        supplierId: form.supplierId,
        warehouseId: form.warehouseId || undefined,
        currency: form.currency,
        paidAmount: form.paidAmount.trim() || '0',
        method: form.method,
        dueDate: form.dueDate || undefined,
        note: form.note.trim() || undefined,
        lines: lines
          .filter((line) => line.productId && line.qty && line.unitCost)
          .map((line) => ({ productId: line.productId, qty: line.qty, unitCost: line.unitCost })),
      });
      toast('success', t('purchases.received'));
      setOpen(false);
      resetForm();
      reload();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : t('state.error'));
    } finally {
      setBusy(false);
    }
  }

  const validLines = lines.filter((line) => line.productId && line.qty && line.unitCost);

  return (
    <div className="page">
      <PageHeader
        title={t('purchases.title')}
        subtitle={t('purchases.subtitle')}
        actions={
          can('purchases:write') ? (
            <Button
              variant="primary"
              onClick={() => {
                resetForm();
                setOpen(true);
              }}
              disabled={(suppliers?.items.length ?? 0) === 0}
              title={(suppliers?.items.length ?? 0) === 0 ? t('purchases.noSuppliers') : undefined}
            >
              + {t('purchases.new')}
            </Button>
          ) : null
        }
      />

      <Card style={{ padding: 0 }}>
        {loading && !data ? (
          <Spinner label={t('state.loading')} />
        ) : (data?.items.length ?? 0) === 0 ? (
          <EmptyState icon="📥" title={t('purchases.empty')} />
        ) : (
          <div className="table-wrap">
            <table className="table table-mobile">
              <thead>
                <tr>
                  <th>{t('purchases.number')}</th>
                  <th>{t('purchases.supplier')}</th>
                  <th>{t('sales.date')}</th>
                  <th className="num">{t('purchases.total')}</th>
                  <th className="num">{t('purchases.unpaid')}</th>
                  <th>{t('products.status')}</th>
                </tr>
              </thead>
              <tbody>
                {data?.items.map((receipt) => {
                  const unpaid = BigInt(receipt.totalMinor) - BigInt(receipt.paidMinor);
                  return (
                    <tr key={receipt.id}>
                      <td className="mono small strong">{receipt.number}</td>
                      <td>
                        <div className="small strong">{receipt.supplierName}</div>
                        <div className="tiny faint">
                          {receipt.branchName} · {receipt.lineCount} {t('purchases.lines')}
                        </div>
                      </td>
                      <td className="small muted">{formatDate(receipt.createdAt)}</td>
                      <td className="num">
                        <Money minor={receipt.totalMinor} currency={receipt.currency} />
                      </td>
                      <td className="num">
                        {unpaid > 0n ? (
                          <span style={{ color: 'var(--warning)' }}>
                            <Money minor={unpaid.toString()} currency={receipt.currency} />
                          </span>
                        ) : (
                          <Badge tone="positive">{t('finance.settled')}</Badge>
                        )}
                      </td>
                      <td>
                        <Badge>{receipt.status}</Badge>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={t('purchases.new')}
        wide
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              {t('action.cancel')}
            </Button>
            <Button
              variant="primary"
              onClick={() => void submit()}
              disabled={busy || !form.supplierId || validLines.length === 0}
            >
              {busy ? t('state.saving') : t('action.save')}
            </Button>
          </>
        }
      >
        <div className="stack" style={{ gap: 12 }}>
          <div className="row wrap" style={{ gap: 12 }}>
            <Field label={t('purchases.supplier')} className="grow">
              <Select value={form.supplierId} onChange={(event) => setForm({ ...form, supplierId: event.target.value })}>
                <option value="">—</option>
                {(suppliers?.items ?? []).map((supplier) => (
                  <option key={supplier.id} value={supplier.id}>
                    {supplier.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('purchases.warehouse')} className="grow">
              <Select value={form.warehouseId} onChange={(event) => setForm({ ...form, warehouseId: event.target.value })}>
                {warehouses.map((warehouse) => (
                  <option key={warehouse.id} value={warehouse.id}>
                    {warehouse.branchName} · {warehouse.name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          <div className="stack" style={{ gap: 8 }}>
            <span className="eyebrow">{t('purchases.lines')}</span>
            {lines.map((line, index) => (
              <div key={index} className="row wrap" style={{ gap: 8, alignItems: 'flex-end' }}>
                <Field label={t('products.name')} className="grow" style={{ minWidth: 180 }}>
                  <Select
                    value={line.productId}
                    onChange={(event) =>
                      setLines((current) =>
                        current.map((item, position) =>
                          position === index ? { ...item, productId: event.target.value } : item,
                        ),
                      )
                    }
                  >
                    <option value="">—</option>
                    {(products?.items ?? []).map((product) => (
                      <option key={product.id} value={product.id}>
                        {product.name}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label={t('inventory.quantity')} style={{ maxWidth: 110 }}>
                  <Input
                    value={line.qty}
                    inputMode="decimal"
                    dir="ltr"
                    onChange={(event) =>
                      setLines((current) =>
                        current.map((item, position) =>
                          position === index ? { ...item, qty: event.target.value } : item,
                        ),
                      )
                    }
                  />
                </Field>
                <Field label={t('purchases.unitCost')} style={{ maxWidth: 130 }}>
                  <Input
                    value={line.unitCost}
                    inputMode="decimal"
                    dir="ltr"
                    onChange={(event) =>
                      setLines((current) =>
                        current.map((item, position) =>
                          position === index ? { ...item, unitCost: event.target.value } : item,
                        ),
                      )
                    }
                  />
                </Field>
                {lines.length > 1 ? (
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => setLines((current) => current.filter((_, position) => position !== index))}
                    aria-label={t('action.remove')}
                  >
                    ✕
                  </Button>
                ) : null}
              </div>
            ))}
            <Button variant="ghost" size="sm" onClick={() => setLines((current) => [...current, { ...EMPTY_LINE }])}>
              + {t('purchases.addLine')}
            </Button>
          </div>

          <div className="row wrap" style={{ gap: 12 }}>
            <Field label={t('purchases.paidAmount')} className="grow">
              <Input
                value={form.paidAmount}
                inputMode="decimal"
                dir="ltr"
                placeholder="0"
                onChange={(event) => setForm({ ...form, paidAmount: event.target.value })}
              />
            </Field>
            <Field label={t('expenses.method')} className="grow">
              <Select value={form.method} onChange={(event) => setForm({ ...form, method: event.target.value })}>
                {(tenant?.paymentMethods ?? ['cash']).map((method) => (
                  <option key={method} value={method}>
                    {t(`payment.${method}` as never)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('purchases.dueDate')} className="grow">
              <Input type="date" value={form.dueDate} onChange={(event) => setForm({ ...form, dueDate: event.target.value })} />
            </Field>
          </div>

          {error ? <div className="error-text">{error}</div> : null}
        </div>
      </Modal>
    </div>
  );
}
