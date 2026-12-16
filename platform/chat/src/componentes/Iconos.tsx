/** Los íconos, dibujados acá: son doce y una librería trae mil. */
type Props = { readonly className?: string };

function Trazo({ className = "size-6", d }: Props & { d: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

export const IconoClip = (p: Props) => (
  <Trazo {...p} d="m20 11-8.500 8.500a5 5 0 0 1-7-7L13 4a3.400 3.400 0 0 1 4.800 4.800l-8.500 8.400a1.700 1.700 0 0 1-2.400-2.400l7.800-7.700" />
);
export const IconoCamara = (p: Props) => (
  <Trazo {...p} d="M4 8h3l1.600-2.500h6.800L17 8h3a1.500 1.500 0 0 1 1.500 1.500v8A1.500 1.500 0 0 1 20 19H4a1.500 1.500 0 0 1-1.500-1.500v-8A1.500 1.500 0 0 1 4 8Zm8 8.500a3.500 3.500 0 1 0 0-7 3.500 3.500 0 0 0 0 7Z" />
);
export const IconoUbicacion = (p: Props) => (
  <Trazo {...p} d="M12 21s-6.500-5.800-6.500-11a6.500 6.500 0 0 1 13 0c0 5.200-6.500 11-6.500 11Zm0-8.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5Z" />
);
export const IconoCerrar = (p: Props) => <Trazo {...p} d="M6 6l12 12M18 6 6 18" />;
export const IconoBajar = (p: Props) => <Trazo {...p} d="m6 9 6 6 6-6" />;
export const IconoLista = (p: Props) => <Trazo {...p} d="M8 7h12M8 12h12M8 17h12M4 7h.01M4 12h.01M4 17h.01" />;
export const IconoResponder = (p: Props) => <Trazo {...p} d="M9 7 4 12l5 5M4 12h10a6 6 0 0 1 6 6v.500" />;

export const IconoMenu = ({ className = "size-6" }: Props) => (
  <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden="true">
    <circle cx="12" cy="5.500" r="1.900" />
    <circle cx="12" cy="12" r="1.900" />
    <circle cx="12" cy="18.500" r="1.900" />
  </svg>
);

export const IconoEnviar = ({ className = "size-6" }: Props) => (
  <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden="true">
    <path d="M3.200 20.300 21 12 3.200 3.700a.5.5 0 0 0-.7.600L4.600 10.500 14 12l-9.400 1.500-2.100 6.200a.5.5 0 0 0 .7.600Z" />
  </svg>
);

/** Las tildes: una si salió, dos si Migue lo procesó. */
export function IconoTildes({ dobles }: { readonly dobles: boolean }) {
  return (
    <svg viewBox="0 0 18 12" className="h-3 w-[18px]" fill="none" stroke="currentColor" strokeWidth="1.600" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={dobles ? "m1 6.500 3.500 3.500L11.500 2" : "m4 6.500 3.500 3.500L14.500 2"} />
      {dobles && <path d="m8.500 9 1 1 7-8" />}
    </svg>
  );
}

export const IconoReloj = () => (
  <svg viewBox="0 0 12 12" className="size-3" fill="none" stroke="currentColor" strokeWidth="1.200" strokeLinecap="round" aria-hidden="true">
    <circle cx="6" cy="6" r="4.800" />
    <path d="M6 3.500V6l1.700 1" />
  </svg>
);

/** La colita de la burbuja. Se espeja para el otro lado. */
export const Colita = ({ className = "" }: Props) => (
  <svg viewBox="0 0 8 13" className={`absolute top-0 h-[13px] w-2 ${className}`} fill="currentColor" aria-hidden="true">
    <path d="M5.188 0H0v11.193l6.467-8.625C7.526 1.156 6.958 0 5.188 0Z" />
  </svg>
);
