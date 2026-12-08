"use client";

import { useState } from "react";
import { format } from "date-fns";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { DatePicker } from "@/components/ui/date-picker";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { activityActorsOptions, activityLogsOptions } from "@/lib/query-options";
import {
  ACTIVITY_ACTION_LABEL,
  ACTIVITY_MODULES,
} from "@/module/activity/activity.modules";
import type { ActivityLogResponse } from "@/module/activity/activity.serializer";
import { cn } from "@/lib/utils";

const ALL = "all";
const PAGE_SIZE = 25;

// Created / edited / deleted / signed in each read at a glance
const ACTION_TONE: Record<ActivityLogResponse["action"], string> = {
  CREATE: "border-emerald-500/40 text-emerald-700 dark:text-emerald-400",
  UPDATE: "border-sky-500/40 text-sky-700 dark:text-sky-400",
  DELETE: "border-destructive/40 text-destructive",
  SIGN_IN: "text-muted-foreground",
  SIGN_IN_FAILED: "border-amber-500/50 text-amber-700 dark:text-amber-400",
};

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });

export function ActivityLogView() {
  const [actorId, setActorId] = useState(ALL);
  const [moduleKey, setModuleKey] = useState(ALL);
  const [action, setAction] = useState(ALL);
  const [from, setFrom] = useState<Date | undefined>();
  const [to, setTo] = useState<Date | undefined>();
  const [page, setPage] = useState(1);

  // Any filter change starts again from the newest entries
  const filter =
    <T,>(set: (value: T) => void) =>
    (value: T) => {
      set(value);
      setPage(1);
    };

  const { data: actors } = useQuery(activityActorsOptions());
  const { data, isLoading, isFetching } = useQuery(
    activityLogsOptions({
      actorId: actorId === ALL ? undefined : actorId,
      module: moduleKey === ALL ? undefined : moduleKey,
      action: action === ALL ? undefined : action,
      // A picked day is sent as the India day it names, never toISOString()
      from: from ? format(from, "yyyy-MM-dd") : undefined,
      to: to ? format(to, "yyyy-MM-dd") : undefined,
      page,
      limit: PAGE_SIZE,
    }),
  );

  const entries = data?.data ?? [];
  const meta = data?.meta;
  const filtered =
    actorId !== ALL || moduleKey !== ALL || action !== ALL || from !== undefined || to !== undefined;

  const clear = () => {
    setActorId(ALL);
    setModuleKey(ALL);
    setAction(ALL);
    setFrom(undefined);
    setTo(undefined);
    setPage(1);
  };

  const empty = filtered
    ? "Nothing matches these filters."
    : "Nothing recorded yet. Every create, edit and delete, and every sign-in, appears here from now on.";

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="grid grid-cols-2 gap-3 pt-6 md:grid-cols-3 lg:grid-cols-6 lg:items-end">
          <FilterSelect
            label="Person"
            value={actorId}
            onChange={filter(setActorId)}
            options={(actors ?? []).map((a) => [String(a.id), a.name])}
          />
          <FilterSelect
            label="Module"
            value={moduleKey}
            onChange={filter(setModuleKey)}
            options={Object.entries(ACTIVITY_MODULES)}
          />
          <FilterSelect
            label="Action"
            value={action}
            onChange={filter(setAction)}
            options={Object.entries(ACTIVITY_ACTION_LABEL)}
          />
          <div className="space-y-2">
            <Label>From</Label>
            <DatePicker date={from} setDate={(d) => filter(setFrom)(d as Date | undefined)} />
          </div>
          <div className="space-y-2">
            <Label>To</Label>
            <DatePicker date={to} setDate={(d) => filter(setTo)(d as Date | undefined)} />
          </div>
          <Button variant="ghost" onClick={clear} disabled={!filtered} className="justify-self-start">
            <X className="mr-1 h-4 w-4" />
            Clear filters
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardContent className={cn("pt-6 max-sm:pt-0", isFetching && "opacity-70")}>
          {/* Phones: one entry per block */}
          <ul className="divide-y md:hidden">
            {entries.length === 0 ? (
              <li className="text-muted-foreground py-8 text-center text-sm">
                {isLoading ? "Loading…" : empty}
              </li>
            ) : (
              entries.map((entry) => (
                <li key={entry.id} className="space-y-1.5 py-3 text-sm">
                  <div className="flex items-start justify-between gap-3">
                    <span className="min-w-0 font-medium">
                      {entry.reference ?? ACTIVITY_MODULES[entry.module]}
                    </span>
                    <span className="text-muted-foreground shrink-0 text-xs">
                      {when(entry.createdAt)}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    <ActionBadge entry={entry} />
                    <span className="text-muted-foreground">
                      {ACTIVITY_MODULES[entry.module]} · {entry.actorName ?? "Unknown"}
                    </span>
                  </div>
                  {entry.summary && (
                    <p className="text-muted-foreground text-xs">{entry.summary}</p>
                  )}
                </li>
              ))
            )}
          </ul>

          <div className="hidden overflow-x-auto md:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>When</TableHead>
                  <TableHead>Who</TableHead>
                  <TableHead>Action</TableHead>
                  <TableHead>Module</TableHead>
                  <TableHead>Record</TableHead>
                  <TableHead>Details</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {entries.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={6} className="text-muted-foreground py-8 text-center">
                      {isLoading ? "Loading…" : empty}
                    </TableCell>
                  </TableRow>
                ) : (
                  entries.map((entry) => (
                    <TableRow key={entry.id}>
                      <TableCell className="whitespace-nowrap tabular-nums">
                        {when(entry.createdAt)}
                      </TableCell>
                      <TableCell>{entry.actorName ?? "Unknown"}</TableCell>
                      <TableCell>
                        <ActionBadge entry={entry} />
                      </TableCell>
                      <TableCell>{ACTIVITY_MODULES[entry.module] ?? entry.module}</TableCell>
                      <TableCell className="font-medium">{entry.reference ?? "—"}</TableCell>
                      <TableCell className="text-muted-foreground max-w-md text-sm whitespace-normal">
                        {entry.summary ?? "—"}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>

          {meta && meta.total > 0 && (
            <div className="mt-4 flex items-center justify-between gap-3 text-sm">
              <span className="text-muted-foreground tabular-nums">
                {meta.total.toLocaleString("en-IN")} entries · page {meta.page} of{" "}
                {Math.max(meta.totalPages, 1)}
              </span>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => p - 1)}
                >
                  <ChevronLeft className="h-4 w-4" />
                  Newer
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page >= meta.totalPages}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Older
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
            </div>
          )}

          <p className="text-muted-foreground mt-4 text-xs">
            Append-only: entries are never edited or removed, and keep a
            person&apos;s name after their account is deleted.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}

function ActionBadge({ entry }: { entry: ActivityLogResponse }) {
  return (
    <Badge variant="outline" className={ACTION_TONE[entry.action]}>
      {ACTIVITY_ACTION_LABEL[entry.action]}
    </Badge>
  );
}

function FilterSelect({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: [value: string, label: string][];
}) {
  return (
    <div className="space-y-2">
      <Label>{label}</Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>All</SelectItem>
          {options.map(([optionValue, optionLabel]) => (
            <SelectItem key={optionValue} value={optionValue}>
              {optionLabel}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
