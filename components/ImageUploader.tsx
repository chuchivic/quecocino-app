'use client';

import { useRef, useState, type ChangeEvent, type DragEvent } from 'react';

/**
 * Zona de subida de imagen.
 *
 * Decisiones de UX:
 *  - Doble entrada: una zona grande (drop / explorador de archivos) y un
 *    boton "Hacer foto" con capture="environment" que en el movil abre la
 *    camara trasera directamente. Si solo pusieramos `capture`, Android
 *    abriria SIEMPRE la camara y no dejaria elegir de la galeria.
 *  - Aceptamos HEIC/HEIF porque es el formato por defecto del iPhone. Nota:
 *    el navegador no siempre puede PREVISUALIZAR un HEIC; en ese caso la
 *    vista previa puede salir en blanco, pero el analisis funciona igual
 *    (lib/imageCompress lo re-codifica a JPEG cuando el navegador si sabe
 *    decodificarlo, y si no lo manda tal cual: Gemini entiende HEIC).
 *  - Validamos tipo y tamano en el cliente para dar feedback inmediato antes
 *    de procesar nada (el servidor vuelve a validar los bytes: no nos fiamos).
 *  - Aqui NO se sube nada: solo se valida y se avisa al padre. La foto se
 *    reduce en memoria (canvas) y se envia una sola vez al servidor.
 */
const MAX_BYTES = 8 * 1024 * 1024;

type ImageUploaderProps = {
  /** Object URL local de la imagen elegida (para la vista previa). */
  previewUrl: string | null;
  /** Mientras se procesa, bloqueamos la interaccion. */
  disabled?: boolean;
  onSelect: (file: File) => void;
  onError: (message: string) => void;
};

export default function ImageUploader({
  previewUrl,
  disabled = false,
  onSelect,
  onError,
}: ImageUploaderProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);

  function validateAndSelect(file: File | undefined | null) {
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      onError('El archivo debe ser una imagen (JPG, PNG, WEBP o HEIC).');
      return;
    }
    if (file.size > MAX_BYTES) {
      onError('La imagen pesa más de 8 MB. Prueba con una foto más ligera.');
      return;
    }

    onSelect(file);
  }

  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    validateAndSelect(event.target.files?.[0]);
    // Reseteamos el input para poder volver a elegir el MISMO archivo
    // (si no, el evento change no se dispara dos veces con el mismo fichero).
    event.target.value = '';
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setIsDragging(false);
    if (disabled) return;
    validateAndSelect(event.dataTransfer.files?.[0]);
  }

  return (
    <div className="space-y-3">
      {/* Entradas ocultas: los botones visibles solo las disparan por ref. */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handleChange}
        disabled={disabled}
      />
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={handleChange}
        disabled={disabled}
      />

      {previewUrl ? (
        /* --- Estado con imagen elegida: vista previa + acciones --- */
        <div className="overflow-hidden rounded-3xl border border-stone-200 bg-white shadow-card">
          <div className="relative aspect-[4/3] w-full bg-stone-100">
            {/* Usamos <img> en lugar de next/image: la fuente es un blob local
                y no hay ganancia real de optimizacion en el MVP. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={previewUrl}
              alt="Vista previa de la foto de tus ingredientes"
              className="h-full w-full object-cover"
            />
          </div>
          <div className="flex gap-2 p-3">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={disabled}
              className="flex-1 rounded-xl border border-stone-300 bg-white px-4 py-2.5 text-base font-medium text-stone-700 transition active:scale-[0.99] disabled:opacity-50"
            >
              Cambiar foto
            </button>
            <button
              type="button"
              onClick={() => cameraInputRef.current?.click()}
              disabled={disabled}
              className="flex-1 rounded-xl border border-stone-300 bg-white px-4 py-2.5 text-base font-medium text-stone-700 transition active:scale-[0.99] disabled:opacity-50"
            >
              Repetir foto
            </button>
          </div>
        </div>
      ) : (
        /* --- Estado vacio: zona de arrastrar y soltar --- */
        <div
          onDragOver={(event) => {
            event.preventDefault();
            if (!disabled) setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          className={[
            'flex flex-col items-center justify-center gap-3 rounded-3xl border-2 border-dashed px-6 py-10 text-center transition',
            isDragging
              ? 'border-nevera-500 bg-nevera-50'
              : 'border-stone-300 bg-white hover:border-nevera-400 hover:bg-nevera-50/40',
          ].join(' ')}
        >
          <span
            aria-hidden="true"
            className="flex h-14 w-14 items-center justify-center rounded-2xl bg-nevera-100 text-nevera-700"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              className="h-7 w-7"
              strokeWidth={1.8}
              stroke="currentColor"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M3 16.5V6a2.25 2.25 0 0 1 2.25-2.25h13.5A2.25 2.25 0 0 1 21 6v11.25m-18 0A2.25 2.25 0 0 0 5.25 19.5h13.5A2.25 2.25 0 0 0 21 17.25m-18-.75 4.5-4.5 3 3 4.5-4.5 4.5 4.5"
              />
            </svg>
          </span>

          <div>
            <p className="text-lg font-semibold text-stone-800">
              Haz una foto o súbela desde la galería
            </p>
            <p className="mt-1 text-base leading-relaxed text-stone-600">
              Vale cualquier foto de ingredientes: nevera, encimera, despensa o mercado. Con buena
              luz se reconocen mejor.
            </p>
          </div>

          <div className="mt-1 flex w-full flex-col gap-2 sm:flex-row sm:justify-center">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={disabled}
              className="rounded-xl bg-stone-900 px-5 py-3 text-base font-semibold text-white transition active:scale-[0.99] disabled:opacity-50"
            >
              Elegir de la galería
            </button>
            <button
              type="button"
              onClick={() => cameraInputRef.current?.click()}
              disabled={disabled}
              className="rounded-xl border border-stone-300 bg-white px-5 py-3 text-base font-semibold text-stone-700 transition active:scale-[0.99] disabled:opacity-50"
            >
              Hacer foto
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
