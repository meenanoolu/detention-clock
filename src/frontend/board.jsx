import React, { useCallback, useEffect, useState } from "react";
import ForgeReconciler, {
  Button, DynamicTable, Heading, Inline, Label, SectionMessage, Select, Stack, Strong, Text, Textfield,
} from "@forge/react";
import { invoke } from "@forge/bridge";
import { StateLozenge } from "./common.jsx";

const head = {
  cells: ["Work item", "State", "Carrier", "Reference", "On clock", "Starts in (min)", "Exposure"].map((c) => ({ key: c, content: c, isSortable: c !== "State" })),
};

const blank = { carrier: "", freeMinutes: "120", ratePerHour: "75", incrementMinutes: "15", capUsd: "0", startRule: "later" };
const str = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, String(v ?? "")]));

const Setup = () => {
  const [s, setS] = useState(null);
  const [t, setT] = useState(blank);
  const [msg, setMsg] = useState(null);
  const refresh = useCallback(async () => setS(await invoke("getSetup")), []);
  useEffect(() => { refresh(); }, [refresh]);
  const set = (k) => (e) => setT({ ...t, [k]: e.target.value });
  const save = async () => {
    const r = await invoke("saveTerms", t);
    if (r?.error) setMsg({ error: true, text: r.error });
    else { setMsg({ text: `Saved terms for ${r.carrier}.` }); refresh(); }
  };
  if (!s) return null;
  if (s.error) return <SectionMessage appearance="error"><Text>{s.error}</Text></SectionMessage>;
  return (
    <Stack space="space.150">
      <Heading size="small">Carrier contract terms</Heading>
      <Text>Leave Carrier empty to set the default used when a carrier has no terms of its own.</Text>
      <Inline space="space.100" shouldWrap>
        <Stack><Label labelFor="car">Carrier</Label><Textfield id="car" value={t.carrier} onChange={set("carrier")} /></Stack>
        <Stack><Label labelFor="fm">Free minutes</Label><Textfield id="fm" value={t.freeMinutes} onChange={set("freeMinutes")} /></Stack>
        <Stack><Label labelFor="rt">Rate per hour ($)</Label><Textfield id="rt" value={t.ratePerHour} onChange={set("ratePerHour")} /></Stack>
        <Stack><Label labelFor="inc">Increment (min)</Label><Textfield id="inc" value={t.incrementMinutes} onChange={set("incrementMinutes")} /></Stack>
        <Stack><Label labelFor="cap">Cap ($, 0 = none)</Label><Textfield id="cap" value={t.capUsd} onChange={set("capUsd")} /></Stack>
        <Stack>
          <Label labelFor="sr">Clock starts at</Label>
          <Select inputId="sr" value={{ label: t.startRule, value: t.startRule }} onChange={(o) => setT({ ...t, startRule: o.value })}
            options={[{ label: "later", value: "later" }, { label: "arrival", value: "arrival" }, { label: "appointment", value: "appointment" }]} />
        </Stack>
      </Inline>
      <Button appearance="primary" onClick={save}>Save terms</Button>
      {msg ? <SectionMessage appearance={msg.error ? "error" : "success"}><Text>{msg.text}</Text></SectionMessage> : null}
      <Heading size="small">Saved terms</Heading>
      {(s.termsList || []).length === 0 ? <Text>None yet. Every carrier uses the built-in defaults (120 free min, $75/hr, 15-min increments).</Text> : (s.termsList || []).map((x) => (
        <Inline key={x.carrier} space="space.100" alignBlock="center">
          <Text><Strong>{x.carrier}</Strong>: {x.freeMinutes} free min, ${x.ratePerHour}/hr, {x.incrementMinutes}-min steps, cap {x.capUsd ? `$${x.capUsd}` : "none"}, start {x.startRule}</Text>
          <Button appearance="subtle" onClick={() => setT(str({ ...x, carrier: x.carrier === "Default" ? "" : x.carrier }))}>Edit</Button>
        </Inline>
      ))}
      <Heading size="small">Yard system integration</Heading>
      <Text>POST gate events as JSON to this URL with header Authorization: Bearer (token below).</Text>
      <Text>{s.url || "URL unavailable here. Run: forge webtrigger create"}</Text>
      <Text>Token: {s.token}</Text>
      <Text>Body: type is gate_in, dock_in, departed or carrier_delay. Include issueKey or reference, optional at, minutes and note.</Text>
    </Stack>
  );
};

const App = () => {
  const [d, setD] = useState(null);
  const [show, setShow] = useState(false);
  const load = useCallback(async () => setD(await invoke("getBoard")), []);
  useEffect(() => { load(); const t = setInterval(load, 60000); return () => clearInterval(t); }, [load]);
  const seed = async () => { await invoke("seedDemo"); load(); };
  const clear = async () => { await invoke("clearDemo"); load(); };
  if (!d) return <Text>Loading...</Text>;
  if (d.error) return <SectionMessage appearance="error"><Text>{d.error}</Text></SectionMessage>;
  const rows = d.loads.map((l) => ({
    key: l.issueKey,
    cells: [
      { key: l.issueKey, content: l.issueKey },
      { key: l.state, content: <StateLozenge state={l.state} /> },
      { key: l.carrier, content: l.carrier || "-" },
      { key: l.reference, content: l.reference || "-" },
      { key: l.elapsedMinutes, content: l.elapsed },
      { key: l.minutesToDetention ?? 99999, content: l.minutesToDetention ?? "-" },
      { key: l.exposureCents, content: l.exposure },
    ],
  }));
  return (
    <Stack space="space.200">
      {d.hasDemo ? (
        <SectionMessage appearance="information" title="Sample data">
          <Text>These DEMO loads show how Detention Clock works. They never touch Jira. To use it for real, open a Jira work item, use the Detention Clock panel to track it as a load, then clear the demo data.</Text>
        </SectionMessage>
      ) : null}
      <Heading size="large">Detention exposure: {d.totalExposure}</Heading>
      <Text>Money your waiting trucks are costing right now, the invoices you are disputing, and what you have won back.</Text>
      <Text>{d.accruingCount} accruing · {d.endingCount} ending within the warning window</Text>
      <Inline space="space.300" shouldWrap>
        <Stack><Text>In dispute</Text><Heading size="medium">{d.openDisputeTotal}</Heading><Text>{d.openDisputeCount} open</Text></Stack>
        <Stack><Text>Recovered</Text><Heading size="medium">{d.recoveredTotal}</Heading><Text>{d.resolvedDisputeCount} resolved</Text></Stack>
      </Inline>
      <DynamicTable head={head} rows={rows} rowsPerPage={10} emptyView="No loads yet. Open a Jira work item and use the Detention Clock panel to track it as a load, or load the sample data below." />
      <Inline space="space.100">
        {d.hasDemo ? <Button appearance="warning" onClick={clear}>Clear demo data</Button> : <Button onClick={seed}>Load sample data</Button>}
        <Button onClick={load}>Refresh</Button>
        <Button appearance="subtle" onClick={() => setShow(!show)}>{show ? "Hide setup" : "Setup and integration"}</Button>
      </Inline>
      {show ? <Setup /> : null}
    </Stack>
  );
};

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
