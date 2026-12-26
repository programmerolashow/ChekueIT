import { Card, CardHeader } from '../ui/primitives';

const STEPS: Array<[string, string[]]> = [
  ['Before you join', ['Ask staff for the exact network name.', 'Compare it letter by letter with the one on your device.', 'Be careful if the same name appears twice, once with a lock and once without.', 'Turn off file sharing and auto-join.']],
  ['While you are connected', ['Use mobile data for banking and other sensitive accounts.', 'Leave any site that shows a certificate warning.', 'Never give an OTP, PIN, BVN, NIN or account password to join Wi-Fi.', 'Do not install an app, profile or certificate the network asks for.', 'On a computer, choose “Public network” when asked.']],
  ['If something looks wrong', ['Disconnect and forget the network.', 'Change any password you typed, using mobile data.', 'If you gave card details or a code, call your bank on its official number.', 'Report the hotspot in Community reports.']],
];
const LIMITS: Array<[string, string[]]> = [
  ['What ChekueIT can do now', ['Weigh the warning signs you report.', 'Compare network names and sign-in addresses with known ones.', 'Confirm that your connection to ChekueIT itself was encrypted.']],
  ['What it can only advise on', ['Firewall, file sharing and visibility settings.', 'Private DNS.', 'Whether to use a VPN. A VPN hides your traffic from the hotspot, but it does not stop phishing, malware or every attack from the same network.']],
  ['What it cannot do from a browser', ['Scan the Wi-Fi network or other devices on it.', 'Block other people on the network.', 'Read or change settings on your device.', 'Warn you when you join a risky network.']],
];

const Lists = ({ groups }: { groups: Array<[string, string[]]> }) => (
  <div className="mt-4 grid md:grid-cols-3 gap-6">
    {groups.map(([title, items]) => (
      <div key={title} className="min-w-0">
        <h4 className="text-[13px] font-semibold text-ink">{title}</h4>
        <ul className="mt-2 space-y-1.5 text-[13px] text-ink-muted leading-5 list-disc pl-4">{items.map((i) => <li key={i}>{i}</li>)}</ul>
      </div>
    ))}
  </div>
);

export function PublicWifiGuide() {
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader title="Using Wi-Fi in a café, hotel, airport or school" description="Other people share the network with you, and anyone can create a hotspot with any name." />
        <Lists groups={STEPS} />
      </Card>
      <Card>
        <CardHeader title="What ChekueIT does and doesn’t protect" />
        <Lists groups={LIMITS} />
      </Card>
    </div>
  );
}
