import * as React from 'react';
import { Badge } from '@/components/ui/badge';
import { Item, ItemContent, ItemGroup, ItemTitle } from '@/components/ui/item';
import { bestValue, plans, studentAccounts } from './plans';

const copy = {
  id: {
    title: 'Paket dan harga',
    scope: `Untuk satu sekolah dengan maksimal ${studentAccounts} akun siswa. Fitur sama di semua paket.`,
    period: 'per bulan',
    monthly: 'Cocok untuk pekan ujian',
    months: 'bulan',
    save: 'Hemat',
    baseline: 'dibandingkan tarif bulanan',
    note: 'Pratinjau harga. Pembelian belum dibuka.',
  },
  en: {
    title: 'Plans and pricing',
    scope: `One school with up to ${studentAccounts} student accounts. All plans include the same features.`,
    period: 'per month',
    monthly: 'Ideal for exam week',
    months: 'months',
    save: 'Save',
    baseline: 'compared with monthly billing',
    note: 'Pricing preview. Purchases aren’t available yet.',
  },
};

export function SchoolPricing({ locale }: { locale: 'id' | 'en' }) {
  const t = copy[locale];
  const format = locale === 'id' ? 'id-ID' : 'en-US';
  const rupiah = (price: number) => 'Rp' + price.toLocaleString(format);
  const light = React.useRef<HTMLSpanElement>(null);

  React.useEffect(() => {
    const rim = light.current;
    if (!rim || !('IntersectionObserver' in window)) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        rim.toggleAttribute('data-visible', entry.isIntersecting);
      },
      { threshold: 0.1 },
    );
    observer.observe(rim);
    return () => observer.disconnect();
  }, []);

  return (
    <section tabIndex={-1} id="pricing" className="site-section pricing" aria-labelledby="pricing-title">
      <h2 id="pricing-title">{t.title}</h2>
      <p>{t.scope}</p>
      <ItemGroup aria-labelledby="pricing-title">
        {plans.map((plan) => {
          const featured = plan === bestValue;
          return (
            <Item role="listitem" key={plan.months} className={featured ? 'plan-featured' : undefined}>
              {featured && (
                <span ref={light} aria-hidden="true" className="plan-light">
                  <span className="plan-halo" />
                  <span className="plan-rim" />
                </span>
              )}
              <ItemContent>
                <ItemTitle>
                  {plan[locale]}
                  {featured && (
                    <Badge variant="secondary">
                      {t.save}{' '}
                      {plan.saving.toLocaleString(format, { style: 'percent', maximumFractionDigits: 1 })}
                      <span className="sr-only">{t.baseline}</span>
                    </Badge>
                  )}
                </ItemTitle>
                <span className="plan-rate">
                  <strong>{rupiah(plan.perMonth)}</strong>
                  {t.period}
                </span>
                <span className="plan-total">
                  {plan.months === 1
                    ? t.monthly
                    : `${rupiah(plan.priceIdr)} ${locale === 'id' ? 'untuk' : 'for'} ${plan.months} ${t.months}`}
                </span>
              </ItemContent>
            </Item>
          );
        })}
      </ItemGroup>
      <p className="plan-note">{t.note}</p>
    </section>
  );
}
