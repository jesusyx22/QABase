import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HelpdeskPage } from '@/pages/HelpdeskPage'
import {
  requestHelpdeskSync,
  requestSyncStatus,
  requestTicket,
  requestTickets,
  requestUpdateHelpdeskSyncSettings,
} from '@/features/helpdesk/api'

vi.mock('@/features/helpdesk/api', () => ({
  requestHelpdeskSync: vi.fn(),
  requestSyncStatus: vi.fn(),
  requestTicket: vi.fn(),
  requestTickets: vi.fn(),
  requestUpdateHelpdeskSyncSettings: vi.fn(),
}))

const requestTicketsMock = vi.mocked(requestTickets)
const requestTicketMock = vi.mocked(requestTicket)
const requestSyncStatusMock = vi.mocked(requestSyncStatus)
const requestHelpdeskSyncMock = vi.mocked(requestHelpdeskSync)
const requestUpdateSettingsMock = vi.mocked(requestUpdateHelpdeskSyncSettings)

const summary = {
  id: 1,
  reference: 'R-900',
  subject: 'No abre el sistema',
  description: 'Detalle completo',
  status: 'new',
  statusLabel: 'Nuevo',
  requester: 'Jesus Arratia',
  organization: 'QA',
  team: 'Soporte',
  analyst: 'JORGE',
  reportedAt: '2026-10-01T00:00:00.000Z',
  createdAt: '2026-10-01T00:00:00.000Z',
  lastSyncedAt: '2026-10-02T00:00:00.000Z',
  attachments: [],
}

const successStatus = {
  status: 'success' as const,
  lastStartedAt: '2026-10-02T00:00:00.000Z',
  lastFinishedAt: '2026-10-02T00:00:00.000Z',
  message: null,
  createdCount: 1,
  updatedCount: 0,
  rejectedCount: 0,
  autoSyncEnabled: true,
  intervalMinutes: 15,
  authBlocked: false,
  configured: true,
}

beforeEach(() => {
  vi.clearAllMocks()
  requestSyncStatusMock.mockResolvedValue(successStatus)
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('HelpdeskPage', () => {
  it('muestra la sincronización de solo lectura, el resumen y el botón Sincronizar ahora', async () => {
    requestTicketsMock.mockResolvedValue([summary])

    render(<HelpdeskPage />)

    expect(await screen.findByText('R-900')).toBeInTheDocument()
    expect(screen.getByText('Nuevo')).toBeInTheDocument()
    expect(screen.getByText('JORGE')).toBeInTheDocument()
    expect(screen.getByText('Detalle completo')).toBeInTheDocument()
    expect(screen.getByText(/Sincronización de solo lectura/)).toBeInTheDocument()
    expect(
      screen.getByText(/QABase consulta únicamente los requerimientos \(R-\) reportados por ti/),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /Importar CSV/ }),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /crear ticket/i }),
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Sincronizar ahora' }),
    ).toBeEnabled()
    expect(
      screen.getByRole('button', { name: 'Actualizar lista' }),
    ).toBeInTheDocument()
    expect(requestTicketsMock).toHaveBeenCalledWith('')
  })

  it('ejecuta Sincronizar ahora y muestra el resumen de cambios', async () => {
    requestTicketsMock.mockResolvedValue([summary])
    requestHelpdeskSyncMock.mockResolvedValue({
      created: 2,
      updated: 1,
      rejected: [],
      syncStatus: { ...successStatus, createdCount: 2, updatedCount: 1 },
    })

    render(<HelpdeskPage />)

    fireEvent.click(await screen.findByRole('button', { name: 'Sincronizar ahora' }))

    await waitFor(() => expect(requestHelpdeskSyncMock).toHaveBeenCalledTimes(1))
    expect(
      await screen.findByText(/Sincronización completa: 2 creados, 1 actualizados/),
    ).toBeInTheDocument()
  })

  it('permite pausar el auto-sync y muestra el aviso si authBlocked es true', async () => {
    requestTicketsMock.mockResolvedValue([])
    requestSyncStatusMock.mockResolvedValue({
      ...successStatus,
      authBlocked: true,
    })
    requestUpdateSettingsMock.mockResolvedValue({
      ...successStatus,
      authBlocked: true,
      autoSyncEnabled: false,
    })

    render(<HelpdeskPage />)

    expect(
      await screen.findByText('Auto-sync pausado por seguridad'),
    ).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Pausar auto-sync' }))

    await waitFor(() =>
      expect(requestUpdateSettingsMock).toHaveBeenCalledWith({
        autoSyncEnabled: false,
        intervalMinutes: 15,
      }),
    )
  })

  it('muestra la copia vacía sin acciones de importación ni creación', async () => {
    requestTicketsMock.mockResolvedValue([])

    render(<HelpdeskPage />)

    expect(await screen.findByText('Sin tickets sincronizados')).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /Importar CSV/ }),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /crear ticket/i }),
    ).not.toBeInTheDocument()
  })

  it('muestra el error del servidor y permite reintentar', async () => {
    requestTicketsMock.mockRejectedValue(
      new Error('No se pudo leer la copia local.'),
    )

    render(<HelpdeskPage />)

    expect(
      await screen.findByText('No se pudo leer la copia local.'),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Reintentar' }),
    ).toBeInTheDocument()
    expect(requestTicketMock).not.toHaveBeenCalled()
  })

  it('abre el detalle con visualización inline y descarga de adjuntos', async () => {
    requestTicketsMock.mockResolvedValue([summary])
    requestTicketMock.mockResolvedValue({
      ...summary,
      attachments: [
        {
          id: 7,
          fileName: 'captura.png',
          contentType: 'image/png',
          sizeBytes: 2048,
          downloadUrl: '/api/helpdesk/attachments/7/download',
          previewUrl: '/api/helpdesk/attachments/7/download?inline=1',
        },
      ],
    })

    render(<HelpdeskPage />)

    fireEvent.click(
      await screen.findByRole('button', { name: /Ver detalle del ticket/ }),
    )

    expect(await screen.findByText('Requerimiento R-900')).toBeInTheDocument()
    expect(screen.getAllByText('Detalle completo').length).toBeGreaterThanOrEqual(2)
    expect(screen.getByRole('link', { name: 'Visualizar captura.png' })).toHaveAttribute(
      'href',
      '/api/helpdesk/attachments/7/download?inline=1',
    )
    expect(screen.getByRole('link', { name: 'Descargar captura.png' })).toHaveAttribute(
      'href',
      '/api/helpdesk/attachments/7/download',
    )
    expect(screen.getByRole('img', { name: 'captura.png' })).toHaveAttribute(
      'src',
      '/api/helpdesk/attachments/7/download?inline=1',
    )
  })

  it('filtra por rango de fecha y permite invertir el orden por fecha', async () => {
    requestTicketsMock.mockResolvedValue([
      summary,
      {
        ...summary,
        id: 2,
        reference: 'R-905',
        subject: 'Ticket reciente',
        analyst: 'ANA',
        reportedAt: '2026-10-15T00:00:00.000Z',
      },
    ])

    render(<HelpdeskPage />)

    expect(await screen.findByText('R-905')).toBeInTheDocument()

    const rowsDesc = screen.getAllByRole('row')
    expect(rowsDesc[1]).toHaveTextContent('R-905')
    expect(rowsDesc[2]).toHaveTextContent('R-900')

    fireEvent.click(
      screen.getByRole('button', { name: /Ordenar por fecha de inicio/ }),
    )

    const rowsAsc = screen.getAllByRole('row')
    expect(rowsAsc[1]).toHaveTextContent('R-900')
    expect(rowsAsc[2]).toHaveTextContent('R-905')

    fireEvent.change(screen.getByLabelText('Fecha desde'), {
      target: { value: '2026-10-10' },
    })

    expect(screen.queryByText('R-900')).not.toBeInTheDocument()
    expect(screen.getByText('R-905')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Limpiar filtros' }))
    expect(screen.getByText('R-900')).toBeInTheDocument()
  })

  it('indica cuando el detalle no tiene adjuntos', async () => {
    requestTicketsMock.mockResolvedValue([
      { ...summary, description: null },
    ])
    requestTicketMock.mockResolvedValue({ ...summary, description: null })

    render(<HelpdeskPage />)

    fireEvent.click(
      await screen.findByRole('button', { name: /Ver detalle del ticket/ }),
    )

    expect(await screen.findByText('Sin descripción')).toBeInTheDocument()
    expect(screen.getByText('Sin adjuntos')).toBeInTheDocument()
  })
})
