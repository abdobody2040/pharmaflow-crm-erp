import { PageHeader, Stat, badgeTone } from "@/components/Page";
import { useAuth } from "@/_core/hooks/useAuth";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useLanguage } from "@/contexts/LanguageContext";
import { trpc } from "@/lib/trpc";
import { Send } from "lucide-react";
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
export default function MarketingPage() {
  const { user } = useAuth();
  const { tr } = useLanguage();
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
  const reach = trpc.marketing.campaigns.reach.useQuery(
    {
      channel: campaign.channel,
      segmentId: campaign.segmentId === "none" ? undefined : campaign.segmentId,
    },
    { enabled: canManage }
  );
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
      toast.success(
        `${tr("Messages ready to send:")} ${data.queued}. ${tr("Left out because they did not agree:")} ${data.withoutConsent}`
      );
      utils.marketing.campaigns.list.invalidate();
    },
    onError: error => toast.error(tr(error.message)),
  });
  const dispatch = trpc.marketing.campaigns.dispatch.useMutation({
    onSuccess: data => {
      toast.success(
        `${tr("Sent:")} ${data.sent}. ${tr("Not sent:")} ${data.failed}. ${tr("Opted out meanwhile:")} ${data.skipped}`
      );
      utils.marketing.campaigns.list.invalidate();
    },
    onError: error => toast.error(error.message),
  });
  if (!user || (!canManage && !canAnalyze)) return <AccessDenied />;
  return (
    <div className="space-y-6">
      <PageHeader
        title="Marketing & approved content"
        description="Build attribute-based audiences, govern HCP content, stage multi-channel outreach, and retain auditable presentation evidence."
      />
      <Tabs
        defaultValue={canManage ? "campaigns" : "analytics"}
        className="space-y-5"
      >
        <TabsList className="h-auto flex-wrap justify-start gap-1 bg-muted p-1">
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
                <h3 className="text-base font-medium">Create campaign</h3>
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
                    className="w-full"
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
                  {campaign.channel === "whatsapp" && (
                    <p className="text-xs leading-5 text-muted-foreground">
                      {tr(
                        "The first button of the WhatsApp template must be a link to this address, so customers can stop messages:"
                      )}{" "}
                      <span
                        dir="ltr"
                        data-i18n-dynamic="true"
                        className="break-all"
                      >
                        {`${window.location.origin}/unsubscribe/{{1}}`}
                      </span>
                    </p>
                  )}
                  {reach.data && (
                    <p className="text-sm leading-6 text-secondary-foreground">
                      {tr("Agreed to messages on this channel:")}{" "}
                      <span className="tabular-nums" dir="ltr">
                        {reach.data.agreed} / {reach.data.withAddress}
                      </span>
                      <span className="block text-xs text-muted-foreground">
                        {tr(
                          "Only they receive the campaign. The sender and an opt-out link are added to each message."
                        )}
                      </span>
                      {!reach.data.senderReady && (
                        <span className="block text-xs text-destructive">
                          {tr(
                            "Write the sender name and address on the Data protection page first."
                          )}
                        </span>
                      )}
                    </p>
                  )}
                  <Button
                    className="w-full"
                    disabled={campaignCreate.isPending}
                  >
                    Save campaign draft
                  </Button>
                </form>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-5">
                <h3 className="text-base font-medium">Campaign control room</h3>
                <div className="mt-4 space-y-3">
                  {campaigns.data?.length ? (
                    campaigns.data.map(item => {
                      const configured =
                        channels.data?.[item.channel].configured;
                      return (
                        <div
                          key={item.id}
                          className="rounded-lg border border-border p-4"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div>
                              <p className="font-medium">{item.name}</p>
                              <p className="mt-1 text-xs capitalize text-muted-foreground">
                                {item.channel} · {item.subject ?? "No subject"}
                              </p>
                            </div>
                            <Badge className={badgeTone(item.status)}>
                              {item.status}
                            </Badge>
                          </div>
                          <div className="mt-3 flex flex-wrap gap-2">
                            {item.status === "draft" && (
                              <Button
                                size="sm"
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
                                onClick={() => dispatch.mutate({ id: item.id })}
                              >
                                <Send className="h-3.5 w-3.5" />
                                Dispatch
                              </Button>
                            )}
                            {item.status === "queued" && !configured && (
                              <span className="self-center text-xs font-medium text-destructive">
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
                    <p className="py-10 text-center text-sm text-muted-foreground">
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
                <h3 className="text-base font-medium">CRM attribute segment</h3>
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
                  <Button className="w-full" disabled={segmentCreate.isPending}>
                    Save segment
                  </Button>
                </form>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-5">
                <h3 className="text-base font-medium">Audience segments</h3>
                <div className="mt-4 space-y-3">
                  {segments.data?.length ? (
                    segments.data.map(item => (
                      <div
                        key={item.id}
                        className="rounded-lg border border-border p-4"
                      >
                        <div className="flex justify-between gap-3">
                          <div>
                            <p className="font-medium">{item.name}</p>
                            <p className="mt-1 text-xs text-muted-foreground">
                              {(item.accountTypes as string[]).join(", ") ||
                                "All account types"}{" "}
                              ·{" "}
                              {(item.specialties as string[]).join(", ") ||
                                "All specialties"}
                            </p>
                          </div>
                          <Badge className={badgeTone(item.status)}>
                            {item.status}
                          </Badge>
                        </div>
                        <div className="mt-3">
                          {item.status === "draft" ? (
                            <Button
                              size="sm"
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
                    <p className="py-10 text-center text-sm text-muted-foreground">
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
            <Stat
              label="Content presentations"
              value={analytics.data?.totals.presentations ?? 0}
            />
            <Stat
              label="Accounts reached"
              value={analytics.data?.totals.accountsReached ?? 0}
            />
          </div>
          <Card className="mt-5">
            <CardContent className="p-5">
              <h3 className="text-base font-medium">Content performance</h3>
              <div className="mt-4 space-y-3">
                {analytics.data?.byContent.length ? (
                  analytics.data.byContent.map(item => (
                    <div
                      key={item.contentId}
                      className="flex items-center justify-between rounded-lg bg-muted p-4"
                    >
                      <span className="font-medium">{item.title}</span>
                      <span className="text-sm text-muted-foreground tabular-nums">
                        {item.presentations} presentations
                      </span>
                    </div>
                  ))
                ) : (
                  <p className="py-10 text-center text-sm text-muted-foreground">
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
