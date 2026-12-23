/**
 * Un dato de una ficha: el rótulo y su valor, dentro de un `<dl className="ficha">`.
 *
 * Se omite si no hay: una fila vacía es ruido, y quien mira la ficha termina
 * salteando las que sí dicen algo. La usan la ficha de un pedido de asesor y la
 * de un aviso sin evidencia clara.
 */
export function Dato({ rotulo, children }: { rotulo: string; children: React.ReactNode }) {
  if (children === null || children === undefined || children === "") return null;
  return (
    <>
      <dt>{rotulo}</dt>
      <dd>{children}</dd>
    </>
  );
}
