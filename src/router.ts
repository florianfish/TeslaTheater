import { useEffect, useState } from 'react';

// Routes dans le hash (#/chaine/…) : pas de configuration serveur, fonctionne sous l'Ingress Home Assistant
export interface Route {
  path: string;
  params: URLSearchParams;
}

const parse = (): Route => {
  const hash = window.location.hash.replace(/^#/, '') || '/';
  const [path, query = ''] = hash.split('?');
  return { path: path || '/', params: new URLSearchParams(query) };
};

export function useRoute(): Route {
  const [route, setRoute] = useState(parse);
  useEffect(() => {
    const onChange = () => setRoute(parse());
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return route;
}

export const navigate = (path: string) => {
  window.location.hash = path;
};
