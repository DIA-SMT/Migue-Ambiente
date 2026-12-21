"use client";

/**
 * Imprime la orden del día.
 *
 * Es un componente de cliente sólo porque `window.print()` vive en el
 * navegador; la hoja impresa es la misma pantalla, con los estilos de
 * `@media print` de global.css que esconden la barra y los filtros y ponen
 * cada zona en su hoja.
 */
export function BotonImprimir({ deshabilitado }: { deshabilitado: boolean }) {
  return (
    <button type="button" disabled={deshabilitado} onClick={() => window.print()}>
      Imprimir
    </button>
  );
}
