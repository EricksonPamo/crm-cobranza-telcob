import { createContext, useContext, ReactNode } from 'react';
import * as db from '../lib/db';

/**
 * Acceso al API desde los componentes.
 *
 * El contexto expone el modulo `lib/db` completo. Antes se re-declaraba cada
 * funcion a mano (230 lineas que solo repetian la firma de db.ts), asi que
 * cada endpoint nuevo habia que escribirlo en tres sitios y era facil que se
 * quedara fuera. Ahora basta con exportarlo desde lib/db.
 *
 * El uso en los componentes no cambia:
 *   const dbApi = useDatabase();
 *   const empresas = await dbApi.getEmpresas();
 */
export type DatabaseContextType = typeof db;

const DatabaseContext = createContext<DatabaseContextType | null>(null);

export function DatabaseProvider({ children }: { children: ReactNode }) {
  return <DatabaseContext.Provider value={db}>{children}</DatabaseContext.Provider>;
}

export function useDatabase() {
  const context = useContext(DatabaseContext);
  if (!context) {
    throw new Error('useDatabase must be used within a DatabaseProvider');
  }
  return context;
}
