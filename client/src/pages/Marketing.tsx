import { useAuth } from "@/_core/hooks/useAuth";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { trpc } from "@/lib/trpc";
import {
  BarChart3,
  CheckCircle2,
  LibraryBig,
  Megaphone,
  Send,
  Target,
} from "lucide-react";
import { FormEvent, useState } from "react";
import { toast } from "sonner";
import { AccessDenied } from "./Tenants";
import MarketingContentManager from "../components/MarketingContentManager";

const managerRoles = ["admin", "manager"];
const analystRoles = ["admin", "manager", "exec"];
const parseList = (value: string) =>
  value
    .split(",")
    .map(item => item.trim())
    .filter(Boolean);
const tone = (status: string) =>
  status === "approved" ||
  status === "active" ||
  status === "completed" ||
  status === "sent"
    ? "bg-[#e9f8f2] text-[#147d66]"
    : status === "draft" || status === "queued"
      ? "bg-[#eef2ff] text-[#5865cf]"
      : "bg-[#fff2ed] text-[#b7594f]";

export default function MarketingPage() {
  const { user } = useAuth();
  const utils = trpc.useUtils();
  const [segment, setSegment] = useState({
    name: "",
    description: "",
    accountTypes: "hcp",
    specialties: "",
    tiers: "",
    territoryIds: "",
  });
  const [content, setContent] = useState({
    title: "",
    description: "",
    contentType: "html" as "html" | "link",
    body: "",
    version: "1.0",
  });
  const [campaign, setCampaign] = useState({
    name: "",
    channel: "email" as "email" | "sms" | "whatsapp",
    subject: "",
    messageBody: "",
    segmentId: "none",
    contentId: "none",
    whatsappTemplateName: "",
  });
  const canManage = !!user && managerRoles.includes(user.role);
  const canAnalyze = !!user && analystRoles.includes(user.role);
  const segments = trpc.marketing.segments.list.useQuery(undefined, {
    enabled: canManage,
  });
  const contents = trpc.marketing.content.list.useQuery(
    { includeUnapproved: true },
    { enabled: canManage }
  );
  const campaigns = trpc.marketing.campaigns.list.useQuery(undefined, {
    enabled: canAnalyze,
  });
  const analytics = trpc.marketing.usage.analytics.useQuery(undefined, {
    enabled: canAnalyze,
  });
  const channels = trpc.marketing.campaigns.channelStatus.useQuery(undefined, {
    enabled: canManage,
  });
  const segmentCreate = trpc.marketing.segments.create.useMutation({
    onSuccess: () => {
      toast.success("Audience segment created");
      setSegment({
        name: "",
        description: "",
        accountTypes: "hcp",
        specialties: "",
        tiers: "",
        territoryIds: "",
      });
      utils.marketing.segments.list.invalidate();
    },
    onError: error => toast.error(error.message),
  });
  const segmentState = trpc.marketing.segments.activate.useMutation({
    onSuccess: () => utils.marketing.segments.list.invalidate(),
    onError: error => toast.error(error.message),
  });
  const contentCreate = trpc.marketing.content.create.useMutation({
    onSuccess: () => {
      toast.success("CLM content saved as a draft");
      setContent({
        title: "",
        description: "",
        contentType: "html",
        body: "",
        version: "1.0",
      });
      utils.marketing.content.list.invalidate();
    },
    onError: error => toast.error(error.message),
  });
  const contentReview = trpc.marketing.content.review.useMutation({
    onSuccess: () => utils.marketing.content.list.invalidate(),
    onError: error => toast.error(error.message),
  });
  const campaignCreate = trpc.marketing.campaigns.create.useMutation({
    onSuccess: () => {
      toast.success("Campaign draft created");
      setCampaign({
        name: "",
        channel: "email",
        subject: "",
        messageBody: "",
        segmentId: "none",
        contentId: "none",
        whatsappTemplateName: "",
      });
      utils.marketing.campaigns.list.invalidate();
    },
    onError: error => toast.error(error.message),
  });
  const campaignReview = trpc.marketing.campaigns.review.useMutation({
    onSuccess: () => utils.marketing.campaigns.list.invalidate(),
    onError: error => toast.error(error.message),
  });
  const campaignQueue = trpc.marketing.campaigns.queue.useMutation({
    onSuccess: data => {
      toast.success(`${data.queued} deliveries staged`);
      utils.marketing.campaigns.list.invalidate();
    },
    onError: error => toast.error(error.message),
  });
  const dispatch = trpc.marketing.campaigns.dispatch.useMutation({
    onSuccess: data => {
      toast.success(
        `Dispatch completed: ${data.sent} sent, ${data.failed} failed`
      );
      utils.marketing.campaigns.list.invalidate();
    },
    onError: error => toast.error(error.message),
  });
  if (!user || (!canManage && !canAnalyze)) return <AccessDenied />;
  return (
    <div className="space-y-6">
      <section className="rounded-3xl bg-[#10203d] p-6 text-white sm:p-8">
        <div className="flex flex-col justify-between gap-5 lg:flex-row lg:items-end">
          <div>
            <p className="text-xs font-bold uppercase tracking-[.15em] text-[#63e1ba]">
              Engagement operations
            </p>
            <h2 className="mt-2 text-3xl font-bold tracking-[-.04em]">
              Marketing & approved content
            </h2>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-300">
              Build attribute-based audiences, govern HCP content, stage
              multi-channel outreach, and retain auditable presentation
              evidence.
            </p>
          </div>
          <Badge className="h-fit border-0 bg-white/10 px-3 py-2 text-[#d7fff0]">
            <CheckCircle2 className="mr-2 h-4 w-4" />
            Tenant-scoped governance
          </Badge>
        </div>
      </section>
      <Tabs
        defaultValue={canManage ? "campaigns" : "analytics"}
        className="space-y-5"
      >
        <TabsList className="h-auto flex-wrap justify-start gap-1 bg-slate-100 p-1">
          {canManage && (
            <>
              <TabsTrigger value="campaigns">Campaigns</TabsTrigger>
              <TabsTrigger value="segments">Audiences</TabsTrigger>
              <TabsTrigger value="content">Approved content</TabsTrigger>
            </>
          )}
          <TabsTrigger value="analytics">Usage analytics</TabsTrigger>
        </TabsList>
        {canManage && (
          <TabsContent
            value="campaigns"
            className="grid gap-5 xl:grid-cols-[.75fr_1.25fr]"
          >
            <Card>
              <CardContent className="p-5">
                <div className="flex items-center gap-2">
                  <Megaphone className="h-5 w-5 text-[#5865cf]" />
                  <h3 className="font-bold">Create campaign</h3>
                </div>
                <form
                  className="mt-4 space-y-3"
                  onSubmit={(event: FormEvent) => {
                    event.preventDefault();
                    campaignCreate.mutate({
                      name: campaign.name,
                      channel: campaign.channel,
                      subject: campaign.subject || undefined,
                      messageBody: campaign.messageBody,
                      segmentId:
                        campaign.segmentId === "none"
                          ? undefined
                          : campaign.segmentId,
                      contentId:
                        campaign.contentId === "none"
                          ? undefined
                          : campaign.contentId,
                      whatsappTemplateName:
                        campaign.whatsappTemplateName || undefined,
                    });
                  }}
                >
                  <Input
                    required
                    value={campaign.name}
                    onChange={event =>
                      setCampaign(current => ({
                        ...current,
                        name: event.target.value,
                      }))
                    }
                    placeholder="Campaign name"
                  />
                  <div className="grid grid-cols-2 gap-3">
                    <select
                      value={campaign.channel}
                      onChange={event =>
                        setCampaign(current => ({
                          ...current,
                          channel: event.target
                            .value as typeof campaign.channel,
                        }))
                      }
                      className="h-10 rounded-md border px-3 text-sm"
                    >
                      <option value="email">Email</option>
                      <option value="sms">SMS</option>
                      <option value="whatsapp">WhatsApp</option>
                    </select>
                    <select
                      value={campaign.segmentId}
                      onChange={event =>
                        setCampaign(current => ({
                          ...current,
                          segmentId: event.target.value,
                        }))
                      }
                      className="h-10 rounded-md border px-3 text-sm"
                    >
                      <option value="none">All active accounts</option>
                      {segments.data
                        ?.filter(item => item.status === "active")
                        .map(item => (
                          <option key={item.id} value={item.id}>
                            {item.name}
                          </option>
                        ))}
                    </select>
                  </div>
                  <select
                    value={campaign.contentId}
                    onChange={event =>
                      setCampaign(current => ({
                        ...current,
                        contentId: event.target.value,
                      }))
                    }
                    className="h-10 w-full rounded-md border px-3 text-sm"
                  >
                    <option value="none">No attached content</option>
                    {contents.data
                      ?.filter(item => item.status === "approved")
                      .map(item => (
                        <option key={item.id} value={item.id}>
                          {item.title} · v{item.version}
                        </option>
                      ))}
                  </select>
                  {campaign.channel === "email" && (
                    <Input
                      required
                      value={campaign.subject}
                      onChange={event =>
                        setCampaign(current => ({
                          ...current,
                          subject: event.target.value,
                        }))
                      }
                      placeholder="Email subject"
                    />
                  )}
                  {campaign.channel === "whatsapp" && (
                    <Input
                      required
                      value={campaign.whatsappTemplateName}
                      onChange={event =>
                        setCampaign(current => ({
                          ...current,
                          whatsappTemplateName: event.target.value,
                        }))
                      }
                      placeholder="Approved WhatsApp template name"
                    />
                  )}
                  <Textarea
                    required
                    value={campaign.messageBody}
                    onChange={event =>
                      setCampaign(current => ({
                        ...current,
                        messageBody: event.target.value,
                      }))
                    }
                    placeholder="Approved campaign message"
                  />
                  <Button
                    className="w-full bg-[#5865cf] hover:bg-[#4654ba]"
                    disabled={campaignCreate.isPending}
                  >
                    Save campaign draft
                  </Button>
                </form>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-5">
                <h3 className="font-bold">Campaign control room</h3>
                <div className="mt-4 space-y-3">
                  {campaigns.data?.length ? (
                    campaigns.data.map(item => {
                      const configured =
                        channels.data?.[item.channel].configured;
                      return (
                        <div
                          key={item.id}
                          className="rounded-xl border border-slate-100 p-4"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div>
                              <p className="font-semibold">{item.name}</p>
                              <p className="mt-1 text-xs capitalize text-slate-500">
                                {item.channel} · {item.subject ?? "No subject"}
                              </p>
                            </div>
                            <Badge className={tone(item.status)}>
                              {item.status}
                            </Badge>
                          </div>
                          <div className="mt-3 flex flex-wrap gap-2">
                            {item.status === "draft" && (
                              <Button
                                size="sm"
                                className="bg-[#147d66]"
                                onClick={() =>
                                  campaignReview.mutate({
                                    id: item.id,
                                    status: "approved",
                                  })
                                }
                              >
                                Approve
                              </Button>
                            )}
                            {item.status === "approved" && (
                              <Button
                                size="sm"
                                className="bg-[#5865cf]"
                                onClick={() =>
                                  campaignQueue.mutate({ id: item.id })
                                }
                              >
                                Stage audience
                              </Button>
                            )}
                            {item.status === "queued" && (
                              <Button
                                size="sm"
                                disabled={!configured || dispatch.isPending}
                                className="bg-[#b7594f]"
                                onClick={() => dispatch.mutate({ id: item.id })}
                              >
                                <Send className="mr-2 h-3.5 w-3.5" />
                                Dispatch
                              </Button>
                            )}
                            {item.status === "queued" && !configured && (
                              <span className="self-center text-xs font-medium text-[#b7594f]">
                                Channel requires live credentials
                              </span>
                            )}{" "}
                            {["draft", "approved", "queued"].includes(
                              item.status
                            ) && (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() =>
                                  campaignReview.mutate({
                                    id: item.id,
                                    status: "cancelled",
                                  })
                                }
                              >
                                Cancel
                              </Button>
                            )}
                          </div>
                        </div>
                      );
                    })
                  ) : (
                    <p className="py-10 text-center text-sm text-slate-400">
                      No campaigns are available.
                    </p>
                  )}
                </div>
              </CardContent>
            </Card>
          </TabsContent>
        )}
        {canManage && (
          <TabsContent
            value="segments"
            className="grid gap-5 xl:grid-cols-[.75fr_1.25fr]"
          >
            <Card>
              <CardContent className="p-5">
                <div className="flex items-center gap-2">
                  <Target className="h-5 w-5 text-[#147d66]" />
                  <h3 className="font-bold">CRM attribute segment</h3>
                </div>
                <form
                  className="mt-4 space-y-3"
                  onSubmit={(event: FormEvent) => {
                    event.preventDefault();
                    segmentCreate.mutate({
                      name: segment.name,
                      description: segment.description || undefined,
                      selector: {
                        accountTypes: parseList(segment.accountTypes) as any,
                        specialties: parseList(segment.specialties),
                        tiers: parseList(segment.tiers) as any,
                        territoryIds: parseList(segment.territoryIds),
                      },
                    });
                  }}
                >
                  <Input
                    required
                    value={segment.name}
                    onChange={event =>
                      setSegment(current => ({
                        ...current,
                        name: event.target.value,
                      }))
                    }
                    placeholder="Segment name"
                  />
                  <Input
                    value={segment.accountTypes}
                    onChange={event =>
                      setSegment(current => ({
                        ...current,
                        accountTypes: event.target.value,
                      }))
                    }
                    placeholder="Account types, e.g. hcp,hospital"
                  />
                  <Input
                    value={segment.specialties}
                    onChange={event =>
                      setSegment(current => ({
                        ...current,
                        specialties: event.target.value,
                      }))
                    }
                    placeholder="Specialties, comma separated"
                  />
                  <Input
                    value={segment.tiers}
                    onChange={event =>
                      setSegment(current => ({
                        ...current,
                        tiers: event.target.value,
                      }))
                    }
                    placeholder="Tiers, e.g. a,b"
                  />
                  <Input
                    value={segment.territoryIds}
                    onChange={event =>
                      setSegment(current => ({
                        ...current,
                        territoryIds: event.target.value,
                      }))
                    }
                    placeholder="Territory IDs, comma separated"
                  />
                  <Textarea
                    value={segment.description}
                    onChange={event =>
                      setSegment(current => ({
                        ...current,
                        description: event.target.value,
                      }))
                    }
                    placeholder="Segment rationale"
                  />
                  <Button
                    className="w-full bg-[#147d66] hover:bg-[#0f6956]"
                    disabled={segmentCreate.isPending}
                  >
                    Save segment
                  </Button>
                </form>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-5">
                <h3 className="font-bold">Audience segments</h3>
                <div className="mt-4 space-y-3">
                  {segments.data?.length ? (
                    segments.data.map(item => (
                      <div
                        key={item.id}
                        className="rounded-xl border border-slate-100 p-4"
                      >
                        <div className="flex justify-between gap-3">
                          <div>
                            <p className="font-semibold">{item.name}</p>
                            <p className="mt-1 text-xs text-slate-500">
                              {(item.accountTypes as string[]).join(", ") ||
                                "All account types"}{" "}
                              ·{" "}
                              {(item.specialties as string[]).join(", ") ||
                                "All specialties"}
                            </p>
                          </div>
                          <Badge className={tone(item.status)}>
                            {item.status}
                          </Badge>
                        </div>
                        <div className="mt-3">
                          {item.status === "draft" ? (
                            <Button
                              size="sm"
                              className="bg-[#147d66]"
                              onClick={() =>
                                segmentState.mutate({
                                  id: item.id,
                                  status: "active",
                                })
                              }
                            >
                              Activate
                            </Button>
                          ) : (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                segmentState.mutate({
                                  id: item.id,
                                  status: "archived",
                                })
                              }
                            >
                              Archive
                            </Button>
                          )}
                        </div>
                      </div>
                    ))
                  ) : (
                    <p className="py-10 text-center text-sm text-slate-400">
                      No audiences are available.
                    </p>
                  )}
                </div>
              </CardContent>
            </Card>
          </TabsContent>
        )}
        {canManage && (
          <TabsContent value="content">
            <MarketingContentManager />
          </TabsContent>
        )}
        <TabsContent value="analytics">
          <div className="grid gap-5 md:grid-cols-2">
            <Card>
              <CardContent className="p-5">
                <BarChart3 className="h-6 w-6 text-[#5865cf]" />
                <p className="mt-3 text-xs font-bold uppercase tracking-[.13em] text-slate-400">
                  Content presentations
                </p>
                <p className="mt-2 text-3xl font-bold">
                  {analytics.data?.totals.presentations ?? 0}
                </p>
                <p className="mt-2 text-sm text-slate-500">
                  Immutable presentation events recorded by reps.
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-5">
                <Target className="h-6 w-6 text-[#147d66]" />
                <p className="mt-3 text-xs font-bold uppercase tracking-[.13em] text-slate-400">
                  Accounts reached
                </p>
                <p className="mt-2 text-3xl font-bold">
                  {analytics.data?.totals.accountsReached ?? 0}
                </p>
                <p className="mt-2 text-sm text-slate-500">
                  Distinct CRM accounts with approved content shown.
                </p>
              </CardContent>
            </Card>
          </div>
          <Card className="mt-5">
            <CardContent className="p-5">
              <h3 className="font-bold">Content performance</h3>
              <div className="mt-4 space-y-3">
                {analytics.data?.byContent.length ? (
                  analytics.data.byContent.map(item => (
                    <div
                      key={item.contentId}
                      className="flex items-center justify-between rounded-xl bg-slate-50 p-4"
                    >
                      <span className="font-semibold">{item.title}</span>
                      <Badge className="bg-[#eef2ff] text-[#5865cf]">
                        {item.presentations} presentations
                      </Badge>
                    </div>
                  ))
                ) : (
                  <p className="py-10 text-center text-sm text-slate-400">
                    Usage analytics will appear after reps present approved
                    content.
                  </p>
                )}
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
