import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import * as builtIns from '@/components/index';
import { List } from '@/pages/List';
import { Surface } from '@/pages/Surface';
import { register, type Module } from '@/runtime/host';

register(builtIns as unknown as Record<string, Module>);
const current = () => new URLSearchParams(location.search).get('s') ?? '';
function App() {
  const [name, setName] = useState(current);
  useEffect(() => { const on = () => setName(current()); addEventListener('popstate', on); return () => removeEventListener('popstate', on); }, []);
  const go = (s: string) => { history.pushState(null, '', s ? `?s=${encodeURIComponent(s)}` : '.'); setName(s); };
  return name ? <Surface key={name} name={name} toList={() => go('')} /> : <List go={go} />;
}
createRoot(document.getElementById('root')!).render(<App />);
