import { useMemo, useState } from 'react';
import { CURRENCIES, type CurrencyCode } from '../../shared/currency';
import { FIELD_LABELS, getIndustry, type ProductField } from '../../shared/industries';
import { minorToDecimalString } from '../../shared/money';
import { apiDelete, apiGet, apiPatch, apiPost, ApiError } from '../api/client';
import { useLoader } from '../hooks/useLoader';
import { useI18n } from '../i18n';
import { useApp } from '../state/AppContext';
import type { Category, Product } from '../types';
import { Badge, Button, Card, EmptyState, Field, Input, Modal, Money, PageHeader, Qty, Select, Spinner, Textarea } from '../components/ui';

interface FormState {
  name: string;
  kind: 'product' | 'service';
  sku: string;
  barcode: string;
  unit: string;
  price: string;
  cost: string;
  taxRateBp: number;
  trackInventory: boolean;
  reorderPoint: string;
  isActive: boolean;
  categoryId: string;
  description: string;
  attributes: Record<string, string>;
}

const UNITS = ['piece', 'kg', 'g', 'bag', 'bottle', 'carton', 'box', 'jar', 'set', 'plate', 'cup', 'slice', 'service', 'bouquet', 'batch', 'm²'];

function emptyForm(baseCurrency: CurrencyCode, taxRateBp: number): FormState {
  return {
    name: '',
    kind: 'product',
    sku: '',
    barcode: '',
    unit: 'piece',
    price: '',
    cost: '',
    taxRateBp,
    trackInventory: true,
    reorderPoint: '',
    isActive: true,
    categoryId: '',
    description: '',
    attributes: {},
  };
}

function fromProduct(product: Product): FormState {
  const dp = CURRENCIES[(product.currency as CurrencyCode) ?? 'USD'].minorUnits;
  const attributes: Record<string, string> = {};
  for (const [key, value] of Object.entries(product.attributes ?? {})) {
    if (value !== null && value !== undefined && typeof value !== 'object') attributes[key] = String(value);
  }
  return {
    name: product.name,
    kind: product.kind === 'service' ? 'service' : 'product',
    sku: product.sku ?? '',
    barcode: product.barcode ?? '',
    unit: product.unit,
    price: minorToDecimalString(BigInt(product.priceMinor), dp),
    cost: minorToDecimalString(BigInt(product.costMinor), dp),
    taxRateBp: product.taxRateBp,
    trackInventory: product.trackInventory,
    reorderPoint: minorToDecimalString(BigInt(product.reorderPointMilli), 3),
    isActive: product.isActive,
    categoryId: product.categoryId ?? '',
    description: product.description ?? '',
    attributes,
  };
}

export function ProductsPage() {
  const { tenant, can, toast } = useApp();
  const { t, locale } = useI18n();
  const template = getIndustry(tenant?.industryKey);
  const baseCurrency = (tenant?.baseCurrency ?? 'USD') as CurrencyCode;
  const dp = CURRENCIES[baseCurrency].minorUnits;

  const [search, setSearch] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [editing, setEditing] = useState<Product | null>(null);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState<FormState>(() => emptyForm(baseCurrency, tenant?.taxRateBp ?? 0));
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [categoriesOpen, setCategoriesOpen] = useState(false);
  const [newCategory, setNewCategory] = useState('');

  const { data, loading, reload } = useLoader(
    () =>
      apiGet<{ items: Product[]; total: number }>(
        `/products?pageSize=300${search ? `&search=${encodeURIComponent(search)}` : ''}${
          categoryId ? `&categoryId=${categoryId}` : ''
        }&includeInactive=true`,
      ),
    [tenant?.id, search, categoryId],
  );
  const { data: categoryData, reload: reloadCategories } = useLoader(
    () => apiGet<{ items: Category[] }>('/categories'),
    [tenant?.id],
  );

  const items = data?.items ?? [];
  const categories = categoryData?.items ?? [];

  const openCreate = () => {
    setForm(emptyForm(baseCurrency, tenant?.taxRateBp ?? 0));
    setFormError(null);
    setCreating(true);
  };

  const openEdit = (product: Product) => {
    setForm(fromProduct(product));
    setFormError(null);
    setEditing(product);
  };

  async function save() {
    setSaving(true);
    setFormError(null);
    const payload = {
      name: form.name.trim(),
      kind: form.kind,
      sku: form.sku.trim() || null,
      barcode: form.barcode.trim() || null,
      unit: form.unit,
      price: form.price || '0',
      cost: form.cost || '0',
      taxRateBp: form.taxRateBp,
      trackInventory: form.trackInventory,
      reorderPoint: form.reorderPoint || '0',
      isActive: form.isActive,
      categoryId: form.categoryId || null,
      description: form.description.trim() || null,
      attributes: form.attributes,
    };
    try {
      if (editing) await apiPatch(`/products/${editing.id}`, payload);
      else await apiPost('/products', payload);
      toast('success', t('products.saved'));
      setCreating(false);
      setEditing(null);
      reload();
    } catch (caught) {
      setFormError(caught instanceof ApiError ? caught.message : t('state.error'));
    } finally {
      setSaving(false);
    }
  }

  async function archive(product: Product) {
    if (!window.confirm(t('products.deleteConfirm'))) return;
    try {
      await apiDelete(`/products/${product.id}`);
      toast('success', t('products.archive'));
      reload();
    } catch (caught) {
      toast('error', caught instanceof ApiError ? caught.message : t('state.error'));
    }
  }

  async function createCategory() {
    if (!newCategory.trim()) return;
    try {
      await apiPost('/categories', { name: newCategory.trim() });
      setNewCategory('');
      reloadCategories();
      reload();
    } catch (caught) {
      toast('error', caught instanceof ApiError ? caught.message : t('state.error'));
    }
  }

  const fieldLabel = (field: ProductField) =>
    FIELD_LABELS[field.labelKey]?.[locale] ?? field.labelKey;

  const margin = useMemo(() => {
    const price = Number(form.price || 0);
    const cost = Number(form.cost || 0);
    if (!price) return null;
    return ((price - cost) / price) * 100;
  }, [form.price, form.cost]);

  const modalOpen = creating || Boolean(editing);

  return (
    <div className="page">
      <PageHeader
        title={t('products.title')}
        subtitle={t('products.subtitle')}
        actions={
          <>
            {can('products:write') ? (
              <Button onClick={() => setCategoriesOpen(true)}>{t('products.category')}</Button>
            ) : null}
            {can('products:write') ? (
              <Button variant="primary" onClick={openCreate}>
                + {t('products.new')}
              </Button>
            ) : null}
          </>
        }
      />

      <Card className="row wrap" style={{ gap: 10 }}>
        <Input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder={t('products.searchPlaceholder')}
          style={{ maxWidth: 320 }}
        />
        <div className="row wrap grow">
          <button className="chip" data-active={!categoryId} onClick={() => setCategoryId('')}>
            {t('common.all')}
          </button>
          {categories.map((category) => (
            <button
              key={category.id}
              className="chip"
              data-active={categoryId === category.id}
              onClick={() => setCategoryId(category.id)}
            >
              {category.name}
            </button>
          ))}
        </div>
        <Badge>{t('products.count', { count: data?.total ?? items.length })}</Badge>
      </Card>

      <Card style={{ padding: 0 }}>
        {loading && items.length === 0 ? (
          <Spinner label={t('state.loading')} />
        ) : items.length === 0 ? (
          <EmptyState
            icon="📦"
            title={t('products.noProducts')}
            action={
              can('products:write') ? (
                <Button variant="primary" size="sm" onClick={openCreate}>
                  {t('products.new')}
                </Button>
              ) : null
            }
          />
        ) : (
          <div className="table-wrap">
            <table className="table table-mobile">
              <thead>
                <tr>
                  <th>{t('products.name')}</th>
                  <th>{t('products.sku')}</th>
                  <th className="num">{t('products.price')}</th>
                  <th className="num">{t('products.cost')}</th>
                  <th className="num">{t('products.margin')}</th>
                  <th className="num">{t('products.stock')}</th>
                  <th>{t('products.tax')}</th>
                  <th>{t('products.status')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {items.map((product) => {
                  const price = BigInt(product.priceMinor);
                  const cost = BigInt(product.costMinor);
                  const marginValue = price > 0n ? Number(((price - cost) * 100n) / price) : 0;
                  const qty = BigInt(product.qtyMilli);
                  return (
                    <tr key={product.id} data-clickable={can('products:write')} onClick={() => can('products:write') && openEdit(product)}>
                      <td>
                        <div className="strong">{product.name}</div>
                        <div className="tiny faint">{product.categoryName ?? t('products.noCategory')}</div>
                      </td>
                      <td className="mono small">{product.sku ?? '—'}</td>
                      <td className="num">
                        <Money minor={product.priceMinor} currency={product.currency} />
                      </td>
                      <td className="num muted" data-hide="mobile">
                        <Money minor={product.costMinor} currency={product.currency} />
                      </td>
                      <td className="num small" data-hide="mobile">
                        {marginValue}%
                      </td>
                      <td className="num">
                        {product.trackInventory ? (
                          <span className={qty <= BigInt(product.reorderPointMilli) ? '' : 'muted'}>
                            <Qty milli={product.qtyMilli} unit={t(`unit.${product.unit}` as never)} />
                          </span>
                        ) : (
                          <span className="faint">—</span>
                        )}
                      </td>
                      <td className="small muted" data-hide="mobile">
                        {(product.taxRateBp / 100).toFixed(2)}%
                      </td>
                      <td>
                        <Badge tone={product.isActive ? 'positive' : 'default'}>
                          {product.isActive ? t('products.active') : t('products.archived')}
                        </Badge>
                      </td>
                      <td>
                        {can('products:write') && product.isActive ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={(event) => {
                              event.stopPropagation();
                              void archive(product);
                            }}
                          >
                            {t('action.delete')}
                          </Button>
                        ) : null}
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
        open={modalOpen}
        onClose={() => {
          setCreating(false);
          setEditing(null);
        }}
        title={editing ? t('products.editTitle') : t('products.createTitle')}
        wide
        footer={
          <>
            <Button
              variant="ghost"
              onClick={() => {
                setCreating(false);
                setEditing(null);
              }}
            >
              {t('action.cancel')}
            </Button>
            <Button variant="primary" onClick={() => void save()} disabled={saving || !form.name.trim()}>
              {saving ? t('state.saving') : t('action.save')}
            </Button>
          </>
        }
      >
        <div className="stack" style={{ gap: 14 }}>
          <div className="form-grid">
            <Field label={t('products.name')} className="grow">
              <Input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} autoFocus />
            </Field>
            <Field label={t('products.kind')}>
              <Select
                value={form.kind}
                onChange={(event) => setForm({ ...form, kind: event.target.value as 'product' | 'service' })}
              >
                <option value="product">{t('products.product')}</option>
                <option value="service">{t('products.service')}</option>
              </Select>
            </Field>
          </div>

          <div className="form-grid">
            <Field label={t('products.sku')}>
              <Input value={form.sku} onChange={(event) => setForm({ ...form, sku: event.target.value })} dir="ltr" />
            </Field>
            <Field label={t('products.barcode')}>
              <Input value={form.barcode} onChange={(event) => setForm({ ...form, barcode: event.target.value })} dir="ltr" />
            </Field>
            <Field label={t('products.unit')}>
              <Select value={form.unit} onChange={(event) => setForm({ ...form, unit: event.target.value })}>
                {UNITS.map((unit) => (
                  <option key={unit} value={unit}>
                    {t(`unit.${unit}` as never)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('products.category')}>
              <Select value={form.categoryId} onChange={(event) => setForm({ ...form, categoryId: event.target.value })}>
                <option value="">{t('products.noCategory')}</option>
                {categories.map((category) => (
                  <option key={category.id} value={category.id}>
                    {category.name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          <div className="form-grid">
            <Field label={`${t('products.price')} (${baseCurrency})`}>
              <Input
                value={form.price}
                onChange={(event) => setForm({ ...form, price: event.target.value })}
                inputMode="decimal"
                dir="ltr"
                placeholder={dp === 0 ? '0' : `0.${'0'.repeat(dp)}`}
              />
            </Field>
            <Field label={`${t('products.cost')} (${baseCurrency})`}>
              <Input
                value={form.cost}
                onChange={(event) => setForm({ ...form, cost: event.target.value })}
                inputMode="decimal"
                dir="ltr"
              />
            </Field>
            <Field label={t('products.tax')} hint={margin !== null ? `${t('products.margin')}: ${margin.toFixed(1)}%` : undefined}>
              <Input
                type="number"
                min={0}
                max={100}
                step="0.01"
                value={String(form.taxRateBp / 100)}
                onChange={(event) => setForm({ ...form, taxRateBp: Math.round(Number(event.target.value || 0) * 100) })}
                dir="ltr"
              />
            </Field>
            <Field label={t('products.reorderPoint')}>
              <Input
                value={form.reorderPoint}
                onChange={(event) => setForm({ ...form, reorderPoint: event.target.value })}
                inputMode="decimal"
                dir="ltr"
              />
            </Field>
          </div>

          {template.productFields.length > 0 ? (
            <div className="stack" style={{ gap: 10 }}>
              <span className="eyebrow">{t('products.attributes')}</span>
              <div className="form-grid">
                {template.productFields.map((field) => (
                  <Field key={field.key} label={fieldLabel(field)}>
                    {field.type === 'select' ? (
                      <Select
                        value={form.attributes[field.key] ?? ''}
                        onChange={(event) =>
                          setForm({ ...form, attributes: { ...form.attributes, [field.key]: event.target.value } })
                        }
                      >
                        <option value="">—</option>
                        {(field.options ?? []).map((option) => (
                          <option key={option} value={option}>
                            {option}
                          </option>
                        ))}
                      </Select>
                    ) : (
                      <Input
                        type={field.type === 'number' ? 'number' : 'text'}
                        value={form.attributes[field.key] ?? ''}
                        onChange={(event) =>
                          setForm({ ...form, attributes: { ...form.attributes, [field.key]: event.target.value } })
                        }
                      />
                    )}
                  </Field>
                ))}
              </div>
            </div>
          ) : null}

          <Field label={t('common.notes')}>
            <Textarea
              value={form.description}
              onChange={(event) => setForm({ ...form, description: event.target.value })}
            />
          </Field>

          <div className="row wrap" style={{ gap: 18 }}>
            <label className="switch">
              <input
                type="checkbox"
                checked={form.trackInventory}
                onChange={(event) => setForm({ ...form, trackInventory: event.target.checked })}
              />
              <span>{t('products.trackInventory')}</span>
            </label>
            <label className="switch">
              <input
                type="checkbox"
                checked={form.isActive}
                onChange={(event) => setForm({ ...form, isActive: event.target.checked })}
              />
              <span>{t('products.active')}</span>
            </label>
          </div>

          {formError ? <div className="error-text">{formError}</div> : null}
        </div>
      </Modal>

      <Modal open={categoriesOpen} onClose={() => setCategoriesOpen(false)} title={t('products.category')}>
        <div className="stack">
          <div className="row">
            <Input
              value={newCategory}
              onChange={(event) => setNewCategory(event.target.value)}
              placeholder={t('products.category')}
            />
            <Button onClick={() => void createCategory()}>{t('action.add')}</Button>
          </div>
          <div className="list-tight">
            {categories.length === 0 ? (
              <EmptyState title={t('state.empty')} />
            ) : (
              categories.map((category) => (
                <div key={category.id} className="list-row">
                  <span>{category.name}</span>
                  <Badge>{t('products.category')}</Badge>
                </div>
              ))
            )}
          </div>
        </div>
      </Modal>
    </div>
  );
}
