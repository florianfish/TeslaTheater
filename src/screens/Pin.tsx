import { useState } from 'react';
import { Delete, Lock } from 'lucide-react';
import { api, ApiError, type Me } from '../api';

export default function Pin({ me, onUnlocked }: { me: Me; onUnlocked: () => void }) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const length = me.pinLength;

  const submit = async (value: string) => {
    setBusy(true);
    try {
      await api('api/unlock', { body: { pin: value } });
      onUnlocked();
    } catch (e) {
      const body = e instanceof ApiError ? e.body : {};
      if (body.revoked) {
        onUnlocked(); // l'appareil est révoqué : retour à l'écran de jumelage
        return;
      }
      setError(`Code incorrect. Tentatives restantes : ${body.attemptsLeft ?? '?'}`);
      setPin('');
    } finally {
      setBusy(false);
    }
  };

  const press = (key: string) => {
    if (busy) return;
    if (key === 'C') return setPin('');
    if (key === '⌫') return setPin((p) => p.slice(0, -1));
    const next = (pin + key).slice(0, length);
    setPin(next);
    setError('');
    if (next.length === length) submit(next);
  };

  return (
    <main className="flex min-h-full flex-wrap items-center justify-center gap-x-28 gap-y-10 p-10">
      <div className="flex w-[420px] max-w-full flex-col gap-6">
        <div className="flex h-[72px] w-[72px] items-center justify-center rounded-[20px] bg-chip">
          <Lock size={34} aria-hidden="true" />
        </div>
        <h1 className="m-0 text-[44px] font-bold tracking-tight">Code PIN</h1>
        <p className="m-0 text-[19px] leading-normal text-muted">
          {me.device?.name ?? 'Cet appareil'} est verrouillé. 5 erreurs révoquent l’appareil : il faudra le rejumeler.
        </p>
        <div className="flex gap-[18px] py-2" aria-label={`${pin.length} chiffres saisis sur ${length}`}>
          {Array.from({ length }, (_, i) => (
            <span
              key={i}
              className={`h-7 w-7 rounded-full ${i < pin.length ? 'bg-accent' : 'border-[3px] border-[#3A3F48]'}`}
            />
          ))}
        </div>
        <p role="alert" className="m-0 min-h-7 text-[17px] text-danger">
          {error}
        </p>
      </div>
      <div role="group" aria-label="Pavé numérique" className="grid w-[408px] max-w-full grid-cols-3 gap-4">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', '⌫'].map((k) => (
          <button
            key={k}
            type="button"
            onClick={() => press(k)}
            aria-label={k === 'C' ? 'Effacer tout' : k === '⌫' ? 'Effacer un chiffre' : k}
            className={`flex h-[104px] items-center justify-center rounded-3xl text-[38px] font-semibold ${
              k === 'C' || k === '⌫' ? 'bg-transparent text-muted' : 'bg-chip text-[#F2F3F5] active:bg-line'
            }`}
          >
            {k === '⌫' ? <Delete size={36} aria-hidden="true" /> : k}
          </button>
        ))}
      </div>
    </main>
  );
}
