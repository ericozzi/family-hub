"use client";

import { useEffect, useState } from "react";

type Participant = { id: string; name: string };
type Round = { id: string; createdAt: string; participantCount: number };

export default function SecretSantaMiniApp({ onClose }: { onClose?: () => void }) {
  const [participants, setParticipants] = useState<Participant[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [rounds, setRounds] = useState<Round[]>([]);
  const [message, setMessage] = useState("");
  const [status, setStatus] = useState("Loading...");
  const [drawing, setDrawing] = useState(false);

  async function load() {
    const response = await fetch("/api/secret-santa", { cache: "no-store" });
    const result = await response.json();
    if (!response.ok) {
      setStatus(result.detail ?? "Unable to load Secret Santa.");
      return;
    }
    setParticipants(result.participants);
    setSelectedIds(result.participants.map((participant: Participant) => participant.id));
    setRounds(result.rounds);
    setStatus("");
  }

  useEffect(() => {
    void load();
  }, []);

  function toggleParticipant(id: string) {
    setSelectedIds((current) => current.includes(id)
      ? current.filter((value) => value !== id)
      : [...current, id]);
  }

  async function draw() {
    if (selectedIds.length < 2 || !window.confirm(`Draw and email Secret Santa picks for ${selectedIds.length} people?`)) return;
    setDrawing(true);
    setStatus("Drawing picks and sending emails...");
    const response = await fetch("/api/secret-santa", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ participantIds: selectedIds, message })
    });
    const result = await response.json();
    if (!response.ok) {
      setStatus(result.detail ?? "Unable to send Secret Santa picks.");
      setDrawing(false);
      return;
    }
    setStatus(`Sent ${result.participantCount} Secret Santa emails.`);
    setDrawing(false);
    await load();
  }

  return <section className="card secret-santa-card">
    <div className="section-heading">
      <div>
        <p id="secret-santa-dialog-title" className="eyebrow">Secret Santa</p>
        <p className="muted">Randomly draw assignments without assigning anyone to themselves.</p>
      </div>
      <div className="actions">
        <button type="button" className="icon-button" aria-label="Draw and email Secret Santa picks" title="Draw and email picks" onClick={() => void draw()} disabled={drawing || selectedIds.length < 2}><span className="material-symbols-rounded" aria-hidden="true">mail</span></button>
        {onClose && <button type="button" className="secondary icon-button" aria-label="Close Secret Santa" title="Close" onClick={onClose}><span className="material-symbols-rounded" aria-hidden="true">close</span></button>}
      </div>
    </div>
    {participants.length < 2 ? <p className="empty">At least two active household members are required.</p> :
      <>
        <div className="secret-santa-actions">
          <button type="button" className="secondary" onClick={() => setSelectedIds(participants.map((participant) => participant.id))}>Select all</button>
          <button type="button" className="secondary" onClick={() => setSelectedIds([])}>Clear</button>
          <span className="muted">{selectedIds.length} selected</span>
        </div>
        <div className="secret-santa-participants">
          {participants.map((participant) => <label className="secret-santa-participant" key={participant.id}>
            <input type="checkbox" checked={selectedIds.includes(participant.id)} onChange={() => toggleParticipant(participant.id)} />
            <span>{participant.name}</span>
          </label>)}
        </div>
        <label className="secret-santa-message">
          Message for everyone
          <textarea
            aria-label="Secret Santa message"
            placeholder="Add a note to include with each assignment (optional)"
            value={message}
            onChange={(event) => setMessage(event.target.value)}
            maxLength={5000}
          />
        </label>
      </>}
    {status && <p className="muted">{status}</p>}
    {rounds.length > 0 && <p className="muted secret-santa-history">Last draw: {new Date(rounds[0].createdAt).toLocaleString()} · {rounds[0].participantCount} participants</p>}
  </section>;
}
