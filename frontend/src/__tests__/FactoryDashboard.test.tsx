import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { FactoryDashboard } from '@/components/FactoryDashboard';
import { FactoryApiClient } from '@/services/factoryApi';
import { FactoryOfflineSimulator } from '@/services/factorySimulator';

function renderIsolatedDashboard() {
  const simulator = new FactoryOfflineSimulator();
  const apiClient = new FactoryApiClient({ simulator });
  return render(
    <FactoryDashboard
      twinOptions={{
        apiClient,
        enableNetwork: false,
      }}
    />,
  );
}

describe('FactoryDashboard UI & Digital Twin Choreography', () => {
  it('renders all 4 sequential floor stations and contains zero Unicode emojis in the DOM', () => {
    const { container } = renderIsolatedDashboard();

    expect(screen.getByTestId('station-card-STG-CUT')).toBeInTheDocument();
    expect(screen.getByTestId('station-card-STG-SEW')).toBeInTheDocument();
    expect(screen.getByTestId('station-card-STG-ASM')).toBeInTheDocument();
    expect(screen.getByTestId('station-card-STG-FIN')).toBeInTheDocument();

    // Strict No-Emoji Rule check across all rendered DOM text
    const textContent = container.textContent ?? '';
    const emojiRegex = /\p{Extended_Pictographic}/u;
    expect(emojiRegex.test(textContent)).toBe(false);
  });

  it('triggers an RFID scan and updates the scan log, station status, and routing outcome', async () => {
    const user = userEvent.setup();
    renderIsolatedDashboard();

    // Station STN-CUT-01 starts busy with BND-101
    const cutCard = screen.getByTestId('station-card-STG-CUT');
    expect(cutCard).toHaveTextContent('busy');
    expect(cutCard).toHaveTextContent('BND-101');

    // Trigger END-SEW-01 on STN-CUT-01 -> OTHER_DEVICE_END_TOKEN
    await user.click(screen.getByRole('button', { name: 'END-SEW-01' }));
    const outcomeBox = await screen.findByTestId('last-scan-outcome');
    expect(outcomeBox).toHaveTextContent('OTHER_DEVICE_END_TOKEN');

    // Trigger END-CUT-01 on STN-CUT-01 -> OK, clears active bundle, turns station online
    await user.click(screen.getByRole('button', { name: 'END-CUT-01' }));
    await waitFor(() => {
      expect(screen.getByTestId('last-scan-outcome')).toHaveTextContent('OK');
    });

    expect(screen.getByTestId('station-card-STG-CUT')).toHaveTextContent('online');
    expect(screen.getByTestId('station-card-STG-CUT')).toHaveTextContent('IDLE');

    const logList = screen.getByTestId('scan-log-list');
    expect(within(logList).getAllByText('END-CUT-01').length).toBeGreaterThanOrEqual(1);
  });

  it('resolves a skipped stage via Supervisor Bypass', async () => {
    const user = userEvent.setup();
    renderIsolatedDashboard();

    expect(screen.getByTestId('kpi-skipped-alerts')).toHaveTextContent('1');
    const bypassBtn = screen.getByTestId('bypass-btn-BND-102-STG-SEW');
    await user.click(bypassBtn);

    await waitFor(() => {
      expect(screen.getByTestId('kpi-skipped-alerts')).toHaveTextContent('0');
    });

    const bnd102 = screen.getByTestId('bundle-card-BND-102');
    expect(bnd102).toHaveTextContent('bypassed');
    expect(screen.queryByTestId('bypass-btn-BND-102-STG-SEW')).not.toBeInTheDocument();
  });

  it('displays EU ESPR Digital Product Passport JSON-LD and GTIN-14 in the DPP tab', async () => {
    const user = userEvent.setup();
    renderIsolatedDashboard();

    const dppTab = screen.getByRole('tab', { name: /Digital Product Passport/i });
    await user.click(dppTab);

    const dppPanel = await screen.findByTestId('dpp-panel');
    expect(dppPanel).toHaveTextContent('04012345678901');
    expect(dppPanel).toHaveTextContent('D/P');

    const jsonLdBlock = screen.getByTestId('dpp-json-ld');
    expect(jsonLdBlock).toHaveTextContent('DigitalProductPassport');
    expect(jsonLdBlock).toHaveTextContent('https://ec.europa.eu/espr/dpp/v1');
  });
});
