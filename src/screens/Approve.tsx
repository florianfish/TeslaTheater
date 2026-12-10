import { useState, type FormEvent } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { api } from '../api';
import { Button, Field, Message } from '../ui';

export default function Approve({ initialCode }: { initialCode: string }) {
  const [code, setCode] = useState(initialCode);
  const [name, setName] = useState('Tesla');
  const [error, setError] = useState('');
  const [done, setDone] = useState('');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      const { device } = await api<{ device: { name: string } }>('api/pair/approve', { body: { code, name } });
      setDone(device.name);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <main className="flex min-h-full items-center justify-center p-6">
      {done ? (
        <div className="flex w-[440px] max-w-full flex-col items-start gap-4 rounded-3xl bg-panel p-7">
          <CheckCircle2 size={44} className="text-ok" aria-hidden="true" />
          <h1 className="m-0 text-3xl font-bold">« {done} » est autorisé</h1>
          <p className="m-0 text-[17px] leading-normal text-muted">
            La voiture s’ouvre toute seule dans quelques secondes. Elle demandera ensuite le code PIN.
          </p>
          <a href="#/appareils" className="text-[16px] text-[#9DB4FF]">
            Voir les appareils autorisés
          </a>
        </div>
      ) : (
        <form onSubmit={submit} className="flex w-[440px] max-w-full flex-col gap-5 rounded-3xl bg-panel p-7">
          <h1 className="m-0 text-3xl font-bold">Autoriser un appareil</h1>
          <p className="m-0 text-[17px] leading-normal text-muted">
            Vérifie que ce code est bien celui affiché sur l’écran de la voiture.
          </p>
          <Field
            label="Code de vérification"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            placeholder="ABC-123"
            autoCapitalize="characters"
            className="h-16 rounded-2xl border border-[#2E333B] bg-ink px-4 font-mono text-[28px] tracking-[4px] text-[#F2F3F5]"
          />
          <Field label="Nom de l’appareil" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} />
          {error && <Message>{error}</Message>}
          <Button type="submit" variant="primary" className="h-16">
            Autoriser
          </Button>
        </form>
      )}
    </main>
  );
}
