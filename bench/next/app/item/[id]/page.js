export const dynamic = 'force-dynamic';

const fields = [
  ['Group', 'Documentation'],
  ['Region', 'Local'],
  ['Status', 'Active'],
  ['Owner', 'Platform'],
  ['Visibility', 'Public'],
];

export default async function Page({ params }) {
  const { id } = await params;
  return <main><h1>Item {id}</h1><p>Overview of the requested entry.</p><ul>
    {fields.map(([label, value]) => <li key={label}>{label}: {value}</li>)}
  </ul></main>;
}
