import React, { useCallback, useEffect, useState } from "react";
import ForgeReconciler, {
  Box, Button, Heading, Inline, Label, SectionMessage, Stack, Strong, Text, TextArea, Textfield,
} from "@forge/react";
import { invoke, rovo } from "@forge/bridge";
import { StateLozenge, headline, nextStep } from "./common.jsx";

const Create = ({ onDone }) => {
  const [f, setF] = useState({ reference: "", carrier: "", appointmentAt: "" });
  const [err, setErr] = useState(null);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const go = async () => {
    const r = await invoke("createLoad", f);
    if (r?.error) setErr(r.error); else onDone();
  };
  return (
    <Stack space="space.100">
      <Text>Track this work item as a freight load, so Detention Clock can time how long the truck waits at your dock and what that costs.</Text>
      <Label labelFor="ref">Load or PO reference</Label>
      <Textfield id="ref" value={f.reference} onChange={set("reference")} />
      <Label labelFor="carrier">Carrier</Label>
      <Textfield id="carrier" value={f.carrier} onChange={set("carrier")} />
      <Label labelFor="appt">Appointment time in UTC, for example 2026-12-10T08:00:00Z</Label>
      <Inline space="space.100">
        <Textfield id="appt" value={f.appointmentAt} onChange={set("appointmentAt")} />
        <Button onClick={() => setF({ ...f, appointmentAt: new Date().toISOString().slice(0, 19) + "Z" })}>Use now</Button>
      </Inline>
      {err ? <SectionMessage appearance="error"><Text>{err}</Text></SectionMessage> : null}
      <Button appearance="primary" onClick={go}>Start tracking</Button>
    </Stack>
  );
};

const Outcome = ({ issueKey }) => {
  const [settled, setSettled] = useState("");
  const [res, setRes] = useState(null);
  const go = async () => setRes(await invoke("recordOutcome", { issueKey, settledAmountUsd: settled }));
  return (
    <Stack space="space.100">
      <Text>When the carrier settles, record the final amount to add the difference to the recovered ledger.</Text>
      <Inline space="space.100">
        <Textfield placeholder="Settled $ (0 if withdrawn)" value={settled} onChange={(e) => setSettled(e.target.value)} />
        <Button onClick={go}>Record outcome</Button>
      </Inline>
      {res?.error ? <SectionMessage appearance="error"><Text>{res.error}</Text></SectionMessage> : null}
      {res?.recovered ? <SectionMessage appearance="success"><Text>Recovered {res.recovered} (invoiced {res.invoiced}, settled {res.settled}).</Text></SectionMessage> : null}
    </Stack>
  );
};

const Dispute = ({ issueKey }) => {
  const [amount, setAmount] = useState("");
  const [mins, setMins] = useState("");
  const [out, setOut] = useState(null);
  const go = async () => setOut(await invoke("draftDispute", { issueKey, amountUsd: amount, billedMinutes: mins }));
  return (
    <Stack space="space.100">
      <Heading size="small">Check a carrier invoice</Heading>
      <Text>When the carrier bills detention, enter the amount to see how much the evidence supports. If it is too high, you get a dispute letter.</Text>
      <Inline space="space.100">
        <Textfield placeholder="Invoiced $" value={amount} onChange={(e) => setAmount(e.target.value)} />
        <Textfield placeholder="Billed minutes" value={mins} onChange={(e) => setMins(e.target.value)} />
        <Button onClick={go}>Draft dispute</Button>
      </Inline>
      {out?.error ? <SectionMessage appearance="error"><Text>{out.error}</Text></SectionMessage> : null}
      {out?.letter ? (
        <Stack space="space.100">
          <Text><Strong>{out.verdict}</Strong>: supported {out.computed}, invoiced {out.invoiced}, overbilled {out.overbilled}</Text>
          <TextArea value={out.letter} isReadOnly />
          {out.overbilled !== "$0.00" ? <Outcome issueKey={issueKey} /> : null}
        </Stack>
      ) : null}
    </Stack>
  );
};

// Opens the Rovo chat with our agent and a ready question. Shown only when Rovo is on for this site.
const AskAgent = ({ issueKey }) => {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let live = true;
    (async () => {
      try { if (live) setOn(Boolean(await rovo.isEnabled())); } catch (e) { /* Rovo not available here */ }
    })();
    return () => { live = false; };
  }, []);
  if (!on) return null;
  const ask = async () => {
    try {
      await rovo.open({
        type: "forge",
        agentName: "Detention Clock",
        agentKey: "detention-clock-agent",
        prompt: `How much detention exposure does ${issueKey} have, and is it at risk?`,
      });
    } catch (e) { /* ignore: the panel keeps working without the chat */ }
  };
  return <Button onClick={ask}>Ask the Detention Clock agent</Button>;
};

const App = () => {
  const [d, setD] = useState(null);
  const [delay, setDelay] = useState("");
  const [err, setErr] = useState(null);
  const load = useCallback(async () => setD(await invoke("getPanel")), []);
  useEffect(() => {
    load();
    const t = setInterval(load, 60000); // keep the clock live while the issue is open
    return () => clearInterval(t);
  }, [load]);

  const log = async (type, extra = {}) => {
    const r = await invoke("logEvent", { type, ...extra });
    if (r?.error) setErr(r.error); else { setErr(null); load(); }
  };

  if (!d) return <Text>Loading detention clock...</Text>;
  if (d.error) return <SectionMessage appearance="error"><Text>{d.error}</Text></SectionMessage>;
  if (!d.tracked) return <Create onDone={load} />;
  const e = d.exposure;
  return (
    <Stack space="space.150">
      <Inline space="space.100" alignBlock="center">
        <StateLozenge state={e.state} />
        <Heading size="medium">{headline(e)}</Heading>
      </Inline>
      <Text>{nextStep(e)}</Text>
      <Text>
        {e.carrier || "No carrier"} · {e.reference || "no reference"}
        {e.state !== "PENDING" ? ` · on clock ${e.elapsed} · ${e.billableMinutes} billable min` : ""}
      </Text>
      {e.context?.goals?.length ? <Text>Serves goal: {e.context.goals.map((g) => g.name).join(", ")}</Text> : null}
      {e.context?.discussedBy?.length ? <Text>Discussed by: {e.context.discussedBy.map((p) => p.name).join(", ")}</Text> : null}
      {e.context?.notes?.length ? <Text>Some context could not be read: {e.context.notes.join("; ")}</Text> : null}
      {err ? <SectionMessage appearance="error"><Text>{err}</Text></SectionMessage> : null}
      {e.state !== "CLOSED" ? (
        <Inline space="space.100" shouldWrap>
          <Button appearance={e.state === "PENDING" ? "primary" : "default"} onClick={() => log("gate_in")}>Gate in</Button>
          <Button onClick={() => log("dock_in")}>Docked</Button>
          <Button appearance={e.state === "PENDING" ? "default" : "primary"} onClick={() => log("departed")}>Departed</Button>
          <Textfield placeholder="Carrier delay min" value={delay} onChange={(ev) => setDelay(ev.target.value)} />
          <Button onClick={() => { log("carrier_delay", { minutes: Number(delay), note: "carrier-caused delay" }); setDelay(""); }}>Log carrier delay</Button>
        </Inline>
      ) : null}
      <Box>
        <Heading size="small">Evidence timeline</Heading>
        {(e.events || []).length === 0 ? <Text>No events yet.</Text> : (e.events || []).map((ev, i) => (
          <Text key={i}>{ev.at.replace("T", " ").slice(0, 16)} UTC · {ev.type.replace("_", " ")}{ev.minutes ? ` (${ev.minutes} min)` : ""}{ev.source ? ` · ${ev.source.startsWith("user:") ? "logged in Jira" : ev.source}` : ""}</Text>
        ))}
      </Box>
      <AskAgent issueKey={d.issueKey} />
      <Dispute issueKey={d.issueKey} />
    </Stack>
  );
};

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
