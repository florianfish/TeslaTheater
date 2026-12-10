import { useEffect, useState } from 'react';
import { api, type Me } from '../api';
import { Message } from '../ui';

interface Start {
  id: string;
  code: string;
  expiresAt: string;
  approveUrl: string;
}

const steps = [
  'Scanne le QR code avec ton téléphone.',
  'Connecte-toi avec le mot de passe administrateur.',
  'Vérifie que le code affiché correspond, puis touche « Autoriser ».',
];

export default function Pairing({ me, onPaired }: { me: Me; onPaired: () => void }) {
  const [pairing, setPairing] = useState<Start | null>(null);
  const [error, setError] = useState('');
  const [now, setNow] = useState(Date.now());

  // Nouvelle demande au chargement et à chaque expiration
  useEffect(() => {
    if (pairing) return;
    api<Start>('api/pair/start', { body: { name: 'Tesla' } })
      .then((p) => {
        setPairing(p);
        setError('');
      })
      .catch((e) => setError(e.message));
  }, [pairing]);

  useEffect(() => {
    if (!pairing) return;
    const timer = setInterval(async () => {
      setNow(Date.now());
      try {
        const { status } = await api<{ status: string }>(`api/pair/${pairing.id}`);
        if (status === 'approved') onPaired();
        if (status === 'expired') setPairing(null);
      } catch {
        /* réseau : on réessaie au tour suivant */
      }
    }, 2000);
    return () => clearInterval(timer);
  }, [pairing, onPaired]);

  const left = pairing ? Math.max(0, Math.floor((Date.parse(pairing.expiresAt) - now) / 1000)) : 0;

  return (
    <main className="flex min-h-full flex-wrap items-center justify-center gap-x-24 gap-y-10 p-10">
      <div className="flex flex-col items-center gap-5">
        <div className="flex h-[360px] w-[360px] items-center justify-center rounded-[28px] bg-[#F2F3F5] p-8">
          {pairing && <img src={`api/pair/${pairing.id}/qr.svg`} alt="QR code de jumelage" className="h-full w-full" />}
        </div>
        <p className="m-0 flex items-center gap-3 text-[17px] text-muted">
          <span className="h-3 w-3 rounded-full bg-[#FCC419]" aria-hidden="true" />
          En attente de validation… expire dans {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}
        </p>
      </div>
      <div className="flex w-[520px] max-w-full flex-col gap-7">
        <div className="flex flex-col gap-3">
          <span className="text-[15px] font-bold tracking-[1.5px] text-[#9DB4FF]">ACCÈS PRIVÉ</span>
          <h1 className="m-0 text-[44px] leading-tight font-bold tracking-tight">Autoriser cette voiture</h1>
          <p className="m-0 text-[19px] leading-normal text-muted">
            Cet appareil n’est pas encore jumelé. Valide-le depuis ton téléphone, une seule fois.
          </p>
        </div>
        <ol className="m-0 flex list-none flex-col gap-4 p-0">
          {(me.adminLogin ? steps : [steps[0].replace('ton téléphone', 'Home Assistant'), 'Ouvre Tesla IPTV dans la barre latérale de Home Assistant, menu Appareils.', steps[2]]).map((s, i) => (
            <li key={s} className="flex items-start gap-4 text-[19px] leading-normal">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-line font-bold">{i + 1}</span>
              <span className="pt-1.5">{s}</span>
            </li>
          ))}
        </ol>
        <div className="flex items-center gap-5 rounded-[20px] bg-card px-6 py-5">
          <span className="text-[16px] text-muted">Code de vérification</span>
          <strong className="font-mono text-[34px] tracking-[6px]" data-testid="pairing-code">
            {pairing?.code ?? '…'}
          </strong>
        </div>
        {error && <Message>{error}</Message>}
        {me.adminLogin && (
          <a href="#/admin" className="flex min-h-12 items-center text-[16px] text-[#9DB4FF]">
            Je suis l’administrateur : me connecter sur cet appareil
          </a>
        )}
      </div>
    </main>
  );
}
