import { useId, type ReactNode } from 'react'
import { TabBar, type TabBarItem } from '../../primitives/TabBar'

export function FinanceViewTabs<T extends string>({ label, value, items, onChange, children }: {
  label: string; value: T; items: TabBarItem<T>[]; onChange: (value: T) => void; children: ReactNode
}) {
  const prefix = useId()
  return <>
    <TabBar idPrefix={prefix} ariaLabel={label} value={value} items={items} touchTarget role="tablist" onChange={onChange} />
    {items.map(item => <div key={item.value} id={prefix + '-tabpanel-' + item.value} role="tabpanel"
      aria-label={item.label} aria-labelledby={prefix + '-tab-' + item.value} hidden={item.value !== value}
      className={item.value === value ? 'grid min-w-0 gap-4' : undefined}>
      {item.value === value && children}
    </div>)}
  </>
}
