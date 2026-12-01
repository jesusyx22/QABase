import type { DatabaseSync } from 'node:sqlite'
import { inTransaction } from '../../core/transaction'
import { insertSeedPerson } from './repository'

const INITIAL_PEOPLE: Array<{
  sourceId: number
  name: string
  vpnUsername?: string
  sourceIp?: string
}> = [
  { sourceId: 1, name: 'Jhon Javier Cutipa Vargas', vpnUsername: 'sol-jcutipa' },
  { sourceId: 2, name: 'Bernardo Pari Choquehuanca', vpnUsername: 'sol-bpari' },
  { sourceId: 3, name: 'Cleber Vilca Lupacca', vpnUsername: 'sol-cvilcal' },
  { sourceId: 4, name: 'Cliver J. Sonco Clavedias', vpnUsername: 'sol-csoncoc' },
  { sourceId: 5, name: 'Edgar Amador Mamani Calsina', vpnUsername: 'sol-eamador' },
  { sourceId: 6, name: 'Erick Gonzalo Ccori Aragon', vpnUsername: 'sol-eccori' },
  { sourceId: 7, name: 'ALAIN ELWIN ROMAN VILCAPAZA', vpnUsername: 'sol-aroman' },
  { sourceId: 8, name: 'Aldo R. Lezama Phocco', vpnUsername: 'alezamap' },
  { sourceId: 9, name: 'RONALD JOSE CAIRA MAMANI', vpnUsername: 'sol-rcaira' },
  { sourceId: 10, name: 'Maritza Natalia Villacorta Muñoz', vpnUsername: 'sol-mvillacorta' },
  { sourceId: 11, name: 'Kephler Gomez Calizaya', vpnUsername: 'sol-kgomezc' },
  { sourceId: 12, name: 'Carlos Midwar Arque Mamani', vpnUsername: 'sol-carquem' },
  { sourceId: 13, name: 'David Ricardo Huarino Mamani', vpnUsername: 'sol-dhuarinom' },
  { sourceId: 14, name: 'DAVID BRAHYA LAROTA PILCO', vpnUsername: 'sol-dlarotap' },
  { sourceId: 15, name: 'Joel Santos Gómez Alanoca', vpnUsername: 'sol-jgomeza' },
  { sourceId: 16, name: 'Percy Condori Yucra', vpnUsername: 'sol-pcondoriy' },
  { sourceId: 17, name: 'William Vladimir Vilcapaza Choque', vpnUsername: 'sol-wvilcapazac' },
  { sourceId: 18, name: 'Yomara L. Quispe Alanoca', vpnUsername: 'sol-yquispea' },
  { sourceId: 19, name: 'JESUS ANTONY ARRATIA CAMA', vpnUsername: 'jarratia', sourceIp: '10.4.24.18' },
  { sourceId: 20, name: 'LUANE NICOLE SALAS CHOQUE' },
  { sourceId: 21, name: 'JHON EVER MARON PUMA', vpnUsername: 'jmaron' },
]

/**
 * Catálogo inicial insert-only (RN-QA-23, RN-QA-24, RN-QA-25).
 * No renumera, no fusiona homónimos ni corrige grafías.
 */
export function seedPersonal(db: DatabaseSync, now: Date): void {
  const timestamp = now.toISOString()

  inTransaction(db, () => {
    for (const person of INITIAL_PEOPLE) {
      insertSeedPerson(db, {
        sourceId: person.sourceId,
        name: person.name,
        vpnUsername: person.vpnUsername ?? null,
        sourceIp: person.sourceIp ?? null,
        now: timestamp,
      })
    }
  })
}
