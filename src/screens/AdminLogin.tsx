import { useState, type FormEvent } from 'react';
import { ShieldCheck } from 'lucide-react';
import { api, type Me } from '../api';
import { Button, Field, Message } from '../ui';

export default function AdminLogin({ me, onDone }: { me: Me; onDone: () => void }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api('api/admin/login', { body: { password } });
      onDone();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <main className="flex min-h-full items-center justify-center p-6">
      <form onSubmit={submit} className="flex w-[440px] max-w-full flex-col gap-5 rounded-3xl bg-panel p-7">
        <ShieldCheck size={40} className="text-accent" aria-hidden="true" />
        <h1 className="m-0 text-3xl font-bold">Administrateur</h1>
        {me.adminLogin ? (
          <>
            <p className="m-0 text-[17px] leading-normal text-muted">
              Connexion pour autoriser un appareil et gérer les sources.
            </p>
            <Field
              label="Mot de passe"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoFocus
            />
            {error && <Message>{error}</Message>}
            <Button type="submit" variant="primary" className="h-16">
              Se connecter
            </Button>
          </>
        ) : (
          <Message tone="info">
            Aucun mot de passe administrateur n’est défini dans l’add-on : autorise l’appareil depuis la barre latérale
            de Home Assistant (Tesla IPTV › Appareils).
          </Message>
        )}
        <a href="#/" className="text-[16px] text-[#9DB4FF]">
          Retour
        </a>
      </form>
    </main>
  );
}
