"use client";

import { Button, Card, CardBody, CardHeader, Field, Input, Select, TextArea } from "@/components/ui";
import {
  WEEKDAY_LABEL,
  templateSummary,
  templateVariables,
  type AutomationReport,
  type AutomationTemplate,
  type TemplateType,
} from "@/lib/domain/templates";
import { WEEKDAYS } from "@/lib/domain/types";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { removeAutomation, saveAutomation, setAutomationActive } from "./actions";

type RunResult = { ok: boolean; error?: string };

type AutomationKind = Exclude<TemplateType, "email_template">;
type Adding = "automation" | "template" | null;

const AUTOMATION_HINT: Record<AutomationKind, string> = {
  recurring_automation:
    "Sends by itself every week until you turn it off. You can use {student_name}, {grade}, {date}, and {time}.",
  conditional_trigger:
    "Sends by itself when a matching event is booked. You can use {event_title}, {date}, {time}, {location}, {student_name}, or any {name} written as “Name: value” in the event notes. If one is missing, it isn't sent.",
};

const TEMPLATE_HINT =
  "Never sends by itself. Ask in chat, such as “email the office about tutoring”. Whitespace fills it from the matching calendar event, asks you for anything it can’t find, and waits for you to press Send. You can use {event_title}, {date}, {time}, {location}, or any {name} written as “Name: value” in the event notes, such as {student_name}, {grade}, or {materials}.";

export function AutomationsBoard({
  templates,
  report,
  disabled,
}: {
  templates: AutomationTemplate[];
  report: AutomationReport;
  disabled: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState<Adding>(null);
  const locked = disabled || pending;

  const run = (fn: () => Promise<RunResult>, after?: () => void) => {
    setError(null);
    start(async () => {
      const result = await fn();
      if (!result.ok) setError(result.error ?? "Could not update that automation.");
      else {
        after?.();
        router.refresh();
      }
    });
  };

  const automations = templates.filter((t) => t.templateType !== "email_template");
  const emailTemplates = templates.filter((t) => t.templateType === "email_template");

  const close = () => {
    setError(null);
    setEditing(null);
    setAdding(null);
  };

  const open = (kind: Exclude<Adding, null>) => {
    setError(null);
    setEditing(null);
    setAdding(kind);
  };

  const list = (items: AutomationTemplate[], empty: string) =>
    items.length === 0 ? (
      <p className="rounded-[20px] border border-dashed border-border px-5 py-6 text-center text-[13px] leading-relaxed text-ink-3 text-pretty">
        {empty}
      </p>
    ) : (
      items.map((template) =>
        editing === template.id ? (
          <EditorFor
            key={template.id}
            heading={`Edit ${template.title}`}
            initial={template}
            isTemplate={template.templateType === "email_template"}
            locked={locked}
            pending={pending}
            error={error}
            onCancel={close}
            onSubmit={(form) => run(() => saveAutomation({ ...form, id: template.id }), close)}
          />
        ) : (
          <TemplateCard
            key={template.id}
            template={template}
            locked={locked}
            onEdit={() => {
              setError(null);
              setAdding(null);
              setEditing(template.id);
            }}
            onToggle={() => run(() => setAutomationActive(template.id, !template.active))}
            onRemove={() => run(() => removeAutomation(template.id))}
          />
        ),
      )
    );

  return (
    <div className="space-y-8">
      {report.sent.length > 0 && <p className="text-[13px] text-success">Sent {report.sent.join(", ")}.</p>}
      {report.errors.map((message) => (
        <p key={message} className="text-[13px] text-danger">
          {message}
        </p>
      ))}

      <section className="space-y-3">
        <SectionHeading
          title="Automations"
          action="New automation"
          disabled={locked || adding === "automation"}
          onAdd={() => open("automation")}
        />
        {list(automations, "No automations yet. A weekly email, or an email when an event is booked, shows up here.")}
        {adding === "automation" && (
          <EditorFor
            heading="New automation"
            isTemplate={false}
            locked={locked}
            pending={pending}
            error={error}
            onCancel={close}
            onSubmit={(form) => run(() => saveAutomation(form), close)}
          />
        )}
      </section>

      <section className="space-y-3">
        <SectionHeading
          title="Email templates"
          action="New template"
          disabled={locked || adding === "template"}
          onAdd={() => open("template")}
        />
        {list(emailTemplates, "No templates yet. Save one, then ask in chat to use it. It always waits for you to press Send.")}
        {adding === "template" && (
          <EditorFor
            heading="New email template"
            isTemplate
            locked={locked}
            pending={pending}
            error={error}
            onCancel={close}
            onSubmit={(form) => run(() => saveAutomation(form), close)}
          />
        )}
      </section>

      {editing === null && adding === null && error && <p className="text-[13px] text-danger">{error}</p>}
    </div>
  );
}

function SectionHeading({ title, action, disabled, onAdd }: { title: string; action: string; disabled: boolean; onAdd: () => void }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <h2 className="text-[17px] font-semibold tracking-[-0.015em] text-ink">{title}</h2>
      <Button size="sm" variant="secondary" disabled={disabled} onClick={onAdd}>
        {action}
      </Button>
    </div>
  );
}

function TemplateCard({
  template,
  locked,
  onEdit,
  onToggle,
  onRemove,
}: {
  template: AutomationTemplate;
  locked: boolean;
  onEdit: () => void;
  onToggle: () => void;
  onRemove: () => void;
}) {
  const vars = templateVariables(template.payload.subject, template.payload.body);
  const isTemplate = template.templateType === "email_template";
  const showToggle = !isTemplate || !template.active;
  return (
    <Card>
      <CardHeader
        title={template.title}
        description={templateSummary(template)}
        action={showToggle ? <span className="text-[12px] text-ink-3">{template.active ? "On" : "Off"}</span> : undefined}
      />
      <CardBody className="space-y-3 pt-0">
        {vars.length > 0 && (
          <div className="flex flex-wrap gap-1.5" aria-label="Placeholders">
            {vars.map((name) => (
              <code key={name} className="rounded-md bg-surface-2 px-1.5 py-0.5 font-mono text-[11px] text-accent">
                {`{${name}}`}
              </code>
            ))}
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" disabled={locked} onClick={onEdit}>
            Edit
          </Button>
          {showToggle && (
            <Button size="sm" variant="secondary" disabled={locked} onClick={onToggle}>
              {template.active ? "Turn off" : "Turn on"}
            </Button>
          )}
          <Button size="sm" variant="ghost" disabled={locked} onClick={onRemove}>
            Remove
          </Button>
        </div>
      </CardBody>
    </Card>
  );
}

type FormValues = Record<string, FormDataEntryValue | null>;

type EditorProps = {
  heading: string;
  initial?: AutomationTemplate;
  locked: boolean;
  pending: boolean;
  error: string | null;
  onSubmit: (form: FormValues) => void;
  onCancel: () => void;
};

function EditorFor({ isTemplate, ...props }: EditorProps & { isTemplate: boolean }) {
  return isTemplate ? <EmailTemplateForm {...props} /> : <AutomationForm {...props} />;
}

function readForm(el: HTMLFormElement): FormValues {
  const form = new FormData(el);
  return {
    title: form.get("title"),
    templateType: form.get("templateType"),
    weekday: form.get("weekday"),
    time: form.get("time"),
    match: form.get("match"),
    to: form.get("to"),
    subject: form.get("subject"),
    body: form.get("body"),
  };
}

/** Sends by itself: weekly, or when a matching event is booked. */
function AutomationForm({ heading, initial, locked, pending, error, onSubmit, onCancel }: EditorProps) {
  const [kind, setKind] = useState<AutomationKind>(
    initial?.templateType === "conditional_trigger" ? "conditional_trigger" : "recurring_automation",
  );
  const weekly = initial?.schedule.kind === "weekly" ? initial.schedule : null;
  const isWeekly = kind === "recurring_automation";

  return (
    <Card>
      <CardHeader title={heading} description={AUTOMATION_HINT[kind]} />
      <CardBody>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            onSubmit(readForm(e.currentTarget));
          }}
        >
          <Field label="Name">
            <Input name="title" required disabled={locked} defaultValue={initial?.title} placeholder={isWeekly ? "Weekly practice log" : "Tutoring print request"} />
          </Field>
          <Field label="Sends">
            <Select name="templateType" value={kind} disabled={locked} onChange={(e) => setKind(e.target.value as AutomationKind)}>
              <option value="recurring_automation">Every week</option>
              <option value="conditional_trigger">When a matching event is booked</option>
            </Select>
          </Field>
          {isWeekly ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Day">
                <Select name="weekday" defaultValue={weekly?.weekday ?? "fr"} disabled={locked}>
                  {WEEKDAYS.map((day) => (
                    <option key={day} value={day}>
                      {WEEKDAY_LABEL[day]}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Time">
                <Input name="time" type="time" required defaultValue={weekly?.time ?? "18:00"} disabled={locked} />
              </Field>
            </div>
          ) : (
            <Field label="Event title contains" hint="For example, tutoring.">
              <Input name="match" required disabled={locked} defaultValue={initial?.payload.match ?? ""} placeholder="tutoring" />
            </Field>
          )}
          <EmailFields
            initial={initial}
            locked={locked}
            subjectHint={isWeekly ? "Practice log for {date}" : "Print materials for {event_title}"}
            bodyHint={
              isWeekly
                ? "Hi,\n\nHere is my practice log for the week ending {date}.\n\nThanks,\n{student_name}"
                : "Hi,\n\nCould you print {materials} before {event_title} on {date} at {time}?\n\nThanks!"
            }
          />
          <FormButtons pending={pending} locked={locked} label={initial ? "Save changes" : "Save automation"} error={error} onCancel={onCancel} />
        </form>
      </CardBody>
    </Card>
  );
}

/** Never sends by itself. Used from chat, filled from an event, waits for Send. */
function EmailTemplateForm({ heading, initial, locked, pending, error, onSubmit, onCancel }: EditorProps) {
  return (
    <Card>
      <CardHeader title={heading} description={TEMPLATE_HINT} />
      <CardBody>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            onSubmit({ ...readForm(e.currentTarget), templateType: "email_template" });
          }}
        >
          <Field label="Name">
            <Input name="title" required disabled={locked} defaultValue={initial?.title} placeholder="Tutoring print request" />
          </Field>
          <Field label="For events containing" hint="Optional. Helps Whitespace pick the right event, such as tutoring.">
            <Input name="match" disabled={locked} defaultValue={initial?.payload.match ?? ""} placeholder="tutoring" />
          </Field>
          <EmailFields
            initial={initial}
            locked={locked}
            subjectHint="Print materials for {student_name}"
            bodyHint={"Hi,\n\nCould you print {materials} for {student_name} (grade {grade}) before {event_title} on {date} at {time}?\n\nThanks!"}
          />
          <FormButtons pending={pending} locked={locked} label={initial ? "Save changes" : "Save template"} error={error} onCancel={onCancel} />
        </form>
      </CardBody>
    </Card>
  );
}

function EmailFields({ initial, locked, subjectHint, bodyHint }: { initial?: AutomationTemplate; locked: boolean; subjectHint: string; bodyHint: string }) {
  return (
    <>
      <Field label="To" hint="Separate several addresses with commas.">
        <Input
          name="to"
          type="text"
          inputMode="email"
          autoComplete="off"
          spellCheck={false}
          required
          disabled={locked}
          defaultValue={initial?.payload.to}
          placeholder="office@school.edu, coach@school.edu"
        />
      </Field>
      <Field label="Subject">
        <Input name="subject" required disabled={locked} defaultValue={initial?.payload.subject} placeholder={subjectHint} />
      </Field>
      <Field label="Message">
        <TextArea name="body" required rows={6} disabled={locked} defaultValue={initial?.payload.body} placeholder={bodyHint} />
      </Field>
    </>
  );
}

function FormButtons({ pending, locked, label, error, onCancel }: { pending: boolean; locked: boolean; label: string; error: string | null; onCancel: () => void }) {
  return (
    <>
      {error && <p className="text-[13px] text-danger">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={locked}>
          {pending ? "Saving…" : label}
        </Button>
        <Button type="button" variant="ghost" disabled={pending} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </>
  );
}
