import { useMemo, useState } from 'react';
import { apiGet, apiPost, ApiError } from '../api/client';
import { useLoader } from '../hooks/useLoader';
import { useI18n } from '../i18n';
import { useApp } from '../state/AppContext';
import type { Product, StockLevel, StockMovement } from '../types';
import { Badge, Button, Card, EmptyState, Field, Input, Modal, Money, PageHeader, Qty, Select, Spinner } from '../components/ui';

export function InventoryPage() {
  const { tenant, branches, can, toast } = useApp();
  const { t, intlLocale } = useI18n();
  const [tab, setTab] = useState<'levels' | 'movements'>('levels');
  const [warehouseId, setWarehouseId] = useState('');
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [form, setForm] = useState({ productId: '', warehouseId: '', qty: '', note: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const warehouses = useMemo(
    () => branches.flatMap((branch) => branch.warehouses.map((warehouse) => ({ ...warehouse, branchName: branch.name }))),
    [branches],
  );

  const { data: levels, loading: levelsLoading, reload: reloadLevels } = useLoader(
    () => apiGet<{ items: StockLevel[] }>(`/inventory/levels${warehouseId ? `?warehouseId=${warehouseId}` : ''}`),
    [tenant?.id, warehouseId],
  );
  const { data: movements, loading: movementsLoading, reload: reloadMovements } = useLoader(
    () => apiGet<{ items: StockMovement[] }>('/inventory/movements?limit=150'),
    [tenant?.id],
  );
  const { data: products } = useLoader(
    () => apiGet<{ items: Product[] }>('/products?pageSize=300'),
    [tenant?.id],
  );

  const formatDate = (value: string) =>
    new Intl.DateTimeFormat(intlLocale, { dateStyle: 'short', timeStyle: 'short' }).format(new Date(value));

  async function submitAdjust() {
    setBusy(true);
    setError(null);
    try {
      await apiPost('/inventory/adjust', {
        productId: form.productId,
        warehouseId: form.warehouseId || warehouses[0]?.id,
        qty: form.qty,
        note: form.note || undefined,
      });
      toast('success', t('inventory.adjusted'));
      setAdjustOpen(false);
      setForm({ productId: '', warehouseId: '', qty: '', note: '' });
      reloadLevels();
      reloadMovements();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : t('state.error'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page">
      <PageHeader
        title={t('inventory.title')}
        subtitle={t('inventory.subtitle')}
        actions={
          can('inventory:adjust') ? (
            <Button
              variant="primary"
              onClick={() => {
                setForm({ productId: '', warehouseId: warehouses[0]?.id ?? '', qty: '', note: '' });
                setError(null);
                setAdjustOpen(true);
              }}
            >
              {t('inventory.adjust')}
            </Button>
          ) : null
        }
      />

      <Card className="row wrap" style={{ gap: 12 }}>
        <div className="tabs">
          <button className="tab" data-active={tab === 'levels'} onClick={() => setTab('levels')}>
            {t('inventory.levels')}
          </button>
          <button className="tab" data-active={tab === 'movements'} onClick={() => setTab('movements')}>
            {t('inventory.movements')}
          </button>
        </div>
        <Select
          value={warehouseId}
          onChange={(event) => setWarehouseId(event.target.value)}
          style={{ maxWidth: 240 }}
          aria-label={t('inventory.warehouse')}
        >
          <option value="">{t('inventory.allWarehouses')}</option>
          {warehouses.map((warehouse) => (
            <option key={warehouse.id} value={warehouse.id}>
              {warehouse.branchName} · {warehouse.name}
            </option>
          ))}
        </Select>
      </Card>

      {tab === 'levels' ? (
        <Card style={{ padding: 0 }}>
          {levelsLoading && !levels ? (
            <Spinner label={t('state.loading')} />
          ) : (levels?.items.length ?? 0) === 0 ? (
            <EmptyState icon="🏬" title={t('inventory.empty')} />
          ) : (
            <div className="table-wrap">
              <table className="table table-mobile">
                <thead>
                  <tr>
                    <th>{t('products.name')}</th>
                    <th>{t('inventory.warehouse')}</th>
                    <th className="num">{t('inventory.inStock')}</th>
                    <th className="num">{t('products.reorderPoint')}</th>
                    <th className="num">{t('products.price')}</th>
                    <th>{t('products.status')}</th>
                  </tr>
                </thead>
                <tbody>
                  {levels?.items.map((level) => {
                    const qty = BigInt(level.qtyMilli);
                    const reorder = BigInt(level.reorderPointMilli);
                    const state = qty <= 0n ? 'out' : qty <= reorder ? 'low' : 'ok';
                    return (
                      <tr key={`${level.productId}-${level.warehouseId}`}>
                        <td>
                          <div className="strong">{level.productName}</div>
                          <div className="tiny faint mono">{level.sku ?? ''}</div>
                        </td>
                        <td className="small muted">{level.warehouseName}</td>
                        <td className="num">
                          <Qty milli={level.qtyMilli} unit={t(`unit.${level.unit}` as never)} />
                        </td>
                        <td className="num muted small">{Number(reorder) / 1000}</td>
                        <td className="num" data-hide="mobile">
                          <Money minor={level.priceMinor} currency={tenant?.baseCurrency ?? 'USD'} />
                        </td>
                        <td>
                          <Badge tone={state === 'out' ? 'danger' : state === 'low' ? 'warning' : 'positive'}>
                            {state === 'out' ? t('inventory.out') : state === 'low' ? t('inventory.low') : t('inventory.inStock')}
                          </Badge>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      ) : (
        <Card style={{ padding: 0 }}>
          {movementsLoading && !movements ? (
            <Spinner label={t('state.loading')} />
          ) : (movements?.items.length ?? 0) === 0 ? (
            <EmptyState icon="🔁" title={t('inventory.noMovements')} />
          ) : (
            <div className="table-wrap">
              <table className="table table-mobile">
                <thead>
                  <tr>
                    <th>{t('inventory.when')}</th>
                    <th>{t('products.name')}</th>
                    <th>{t('inventory.movementKind')}</th>
                    <th className="num">{t('inventory.delta')}</th>
                    <th>{t('inventory.warehouse')}</th>
                    <th>{t('inventory.by')}</th>
                  </tr>
                </thead>
                <tbody>
                  {movements?.items.map((movement) => (
                    <tr key={movement.id}>
                      <td className="small muted">{formatDate(movement.createdAt)}</td>
                      <td>
                        <div className="strong small">{movement.productName}</div>
                        {movement.note ? <div className="tiny faint">{movement.note}</div> : null}
                      </td>
                      <td>
                        <Badge tone={movement.kind === 'sale' ? 'accent' : movement.kind === 'sale_void' ? 'warning' : 'default'}>
                          {movement.kind}
                        </Badge>
                      </td>
                      <td className="num" style={{ color: BigInt(movement.qtyMilli) < 0n ? 'var(--danger)' : 'var(--positive)' }}>
                        <Qty milli={movement.qtyMilli} />
                      </td>
                      <td className="small muted" data-hide="mobile">
                        {movement.warehouseName}
                      </td>
                      <td className="small muted" data-hide="mobile">
                        {movement.actorName ?? '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      <Modal
        open={adjustOpen}
        onClose={() => setAdjustOpen(false)}
        title={t('inventory.adjustTitle')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setAdjustOpen(false)}>
              {t('action.cancel')}
            </Button>
            <Button variant="primary" onClick={() => void submitAdjust()} disabled={busy || !form.productId || !form.qty}>
              {busy ? t('state.saving') : t('action.save')}
            </Button>
          </>
        }
      >
        <div className="stack" style={{ gap: 12 }}>
          <Field label={t('products.name')}>
            <Select value={form.productId} onChange={(event) => setForm({ ...form, productId: event.target.value })}>
              <option value="">—</option>
              {(products?.items ?? []).map((product) => (
                <option key={product.id} value={product.id}>
                  {product.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('inventory.warehouse')}>
            <Select value={form.warehouseId} onChange={(event) => setForm({ ...form, warehouseId: event.target.value })}>
              {warehouses.map((warehouse) => (
                <option key={warehouse.id} value={warehouse.id}>
                  {warehouse.branchName} · {warehouse.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('inventory.quantity')} hint="+10 / -2.5">
            <Input
              value={form.qty}
              onChange={(event) => setForm({ ...form, qty: event.target.value })}
              inputMode="decimal"
              dir="ltr"
            />
          </Field>
          <Field label={t('inventory.note')}>
            <Input value={form.note} onChange={(event) => setForm({ ...form, note: event.target.value })} />
          </Field>
          {error ? <div className="error-text">{error}</div> : null}
        </div>
      </Modal>
    </div>
  );
}
