export interface ActionState {
  ok: boolean;
  message: string;
  /** Cambia en cada envío para que la UI pueda reaccionar (p. ej. limpiar el formulario). */
  at: number;
  /** Si viene, el navegador carga esta ruta de nuevo (navegación completa, pasa por el proxy). */
  redirectTo?: string;
}

export const initialState: ActionState = { ok: false, message: "", at: 0 };
