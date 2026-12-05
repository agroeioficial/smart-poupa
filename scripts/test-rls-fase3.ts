// Teste de segurança da Fase 3 (pedidos de empréstimo e votação da direção) contra a base de dados real.
// Cria contas e grupos fictícios (@exemplo.test) e apaga-os no fim. Requer SUPABASE_URL,
// SUPABASE_PUBLISHABLE_KEY e SUPABASE_SERVICE_ROLE_KEY. Executar: bun scripts/test-rls-fase3.ts
import { createClient, SupabaseClient } from "@supabase/supabase-js";
import { execFileSync } from "node:child_process";
const URL = process.env.SUPABASE_URL!, ANON = process.env.SUPABASE_PUBLISHABLE_KEY!, SR = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const opts = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(URL, SR, opts);
const tag = "f3t" + Date.now().toString(36);
const mail = (n: string) => `${tag}-${n}@exemplo.test`;
const PW = "Teste-" + tag + "!9";
let pass = 0, fail = 0; const results: string[] = [];
function check(name: string, ok: boolean, extra = "") { ok ? pass++ : fail++; results.push(`${ok ? "PASS" : "FAIL"} | ${name}${extra ? " | " + extra : ""}`); }
const users: Record<string, string> = {};
const cl: Record<string, SupabaseClient> = {};
const groupIds: string[] = [];
const uploaded: string[] = [];
const PDF = new TextEncoder().encode("%PDF-1.4\n% declaracao de teste\n%%EOF");

async function mkUser(n: string) {
  const { data, error } = await admin.auth.admin.createUser({ email: mail(n), password: PW, email_confirm: true, user_metadata: { full_name: "Teste " + n } });
  if (error) throw error; users[n] = data.user.id;
}
async function login(n: string) {
  const c = createClient(URL, ANON, opts);
  const { error } = await c.auth.signInWithPassword({ email: mail(n), password: PW });
  if (error) throw new Error(n + ": " + error.message); cl[n] = c; return c;
}
async function upload(who: string, group: string) {
  const path = `${group}/${users[who]}/emprestimos/${crypto.randomUUID()}.pdf`;
  const { error } = await cl[who].storage.from("comprovativos").upload(path, PDF, { contentType: "application/pdf", upsert: false });
  if (error) throw new Error("upload " + who + ": " + error.message);
  uploaded.push(path); return path;
}

try {
  for (const n of ["owner", "dirA", "tesA", "secA", "memA1", "memA2", "dirB"]) await mkUser(n);
  await admin.from("platform_roles").insert({ user_id: users.owner, role: "agroei_owner" });
  const owner = await login("owner");
  const mk = async (name: string, dir: string) => {
    const { data, error } = await owner.rpc("create_group", { _name: name, _location: "Maputo", _official_phone: "", _official_email: "", _director_name: "Diretor " + dir, _director_email: mail(dir), _director_phone: "840000001" });
    if (error) throw error; groupIds.push(data as string); return data as string;
  };
  const gA = await mk("Grupo Teste F3 A", "dirA"), gB = await mk("Grupo Teste F3 B", "dirB");
  const accept = async (n: string) => {
    const c = await login(n);
    const { data } = await c.from("group_members").select("id").eq("user_id", users[n]);
    const { error } = await c.rpc("accept_invitation", { _member_id: data![0].id });
    if (error) throw error;
  };
  await accept("dirA"); await accept("dirB");
  for (const [n, r] of [["tesA", ["tesoureiro", "membro"]], ["secA", ["secretario"]], ["memA1", ["membro"]], ["memA2", ["membro"]]] as const) {
    const { error } = await cl.dirA.rpc("add_group_member", { _group_id: gA, _full_name: "Pessoa " + n, _email: mail(n), _phone: "840001111", _profession: "Agricultor", _roles: [...r] as any, _id_document_type: "BI", _id_document_number: "T-" + n, _birth_date: "1990-01-01", _address: "Rua" });
    if (error) throw error;
  }
  for (const n of ["tesA", "secA", "memA1", "memA2"]) await accept(n);
  // Preparação fictícia apenas para os testes financeiros; o primeiro acesso é testado na Fase 1.
  await admin.from("member_onboarding").delete().eq("group_id", gA);
  await admin.from("member_status_requests").update({ status: "aprovado" }).eq("group_id", gA).eq("kind", "admissao");
  await admin.from("group_members").update({ status: "ativo" }).eq("group_id", gA).neq("status", "excluido");
  for (const [n, roles] of [["tesA", ["tesoureiro", "membro"]], ["secA", ["secretario"]], ["memA1", ["membro"]], ["memA2", ["membro"]]] as const) {
    const { data: fixtureMember } = await admin.from("group_members").select("id").eq("group_id", gA).eq("user_id", users[n]).single();
    for (const role of roles) await admin.from("group_member_roles").insert({ group_id: gA, member_id: fixtureMember!.id, role } as any);
  }
  const { data: boardA } = await cl.memA1.rpc("group_board", { _group_id: gA });
  if ((boardA?.length ?? 0) !== 3) throw new Error("Direção de teste incompleta: " + JSON.stringify(boardA));

  const submit = (n: string, over: Record<string, unknown>) =>
    cl[n].rpc("submit_loan_request", { _group_id: gA, _amount: 5000, _term_months: 6, _purpose: "Compra de sementes", _declaration_path: "", _guarantee_description: "", _guarantee_path: null, ...over } as any);

  // ---------- Pedido ----------
  const d1 = await upload("memA1", gA);
  check("Recusa pedido sem declaração", !!(await submit("memA1", {})).error);
  check("Recusa valor zero e prazo inválido", !!(await submit("memA1", { _declaration_path: d1, _amount: 0 })).error && !!(await submit("memA1", { _declaration_path: d1, _term_months: 0 })).error);
  check("Recusa finalidade vazia", !!(await submit("memA1", { _declaration_path: d1, _purpose: "  " })).error);
  const dOther = await upload("memA2", gA);
  check("Recusa documento de outra pessoa", !!(await submit("memA1", { _declaration_path: dOther })).error);
  const { data: loan1, error: eL1 } = await submit("memA1", { _declaration_path: d1 });
  check("Membro ativo envia pedido de empréstimo", !eL1 && !!loan1, eL1?.message);
  const { data: l1row } = await cl.memA1.from("loans").select("status, interest_rate").eq("id", loan1 as string).single();
  check("Pedido começa como Submetido", l1row?.status === "submetido");
  check("Mesmo ficheiro não serve para dois pedidos", !!(await submit("memA1", { _declaration_path: d1 })).error);
  const { error: eOut } = await cl.dirB.rpc("submit_loan_request", { _group_id: gA, _amount: 100, _term_months: 1, _purpose: "Fora do grupo", _declaration_path: d1 } as any);
  check("Pessoa de outro grupo não pede empréstimo neste grupo", !!eOut);

  // ---------- Regras do grupo ----------
  const setRules = (n: string, days: number | null, req: boolean, method: string | null, rate: number | null) =>
    cl[n].rpc("set_group_loan_settings", { _group_id: gA, _vote_deadline_days: days, _guarantee_required: req, _interest_method: method, _interest_rate: rate } as any);
  check("Só o Diretor altera as regras de empréstimo", !!(await setRules("secA", 7, true, "fixa_unica", 10)).error && !!(await setRules("tesA", 7, true, "fixa_unica", 10)).error && !!(await setRules("memA1", 7, true, "fixa_unica", 10)).error);
  check("Recusa método sem taxa e taxa acima de 100%", !!(await setRules("dirA", 7, true, "fixa_unica", null)).error && !!(await setRules("dirA", 7, true, "fixa_unica", 150)).error);
  const { error: eRules } = await setRules("dirA", 7, true, "fixa_unica", 10);
  check("Diretor define prazo de 7 dias, garantia obrigatória e juros de 10%", !eRules, eRules?.message);
  const { data: rulesSeen } = await cl.memA2.from("group_loan_settings").select("interest_rate").eq("group_id", gA);
  const { data: rulesOwner } = await owner.from("group_loan_settings").select("group_id");
  const { data: rulesB } = await cl.dirB.from("group_loan_settings").select("group_id").eq("group_id", gA);
  check("Membros veem as regras; AGROEI e outro grupo não", Number(rulesSeen?.[0]?.interest_rate) === 10 && (rulesOwner?.length ?? 0) === 0 && (rulesB?.length ?? 0) === 0);
  const d2 = await upload("memA2", gA);
  check("Com garantia obrigatória, pedido sem garantia é recusado", !!(await submit("memA2", { _declaration_path: d2 })).error);
  const g2 = await upload("memA2", gA);
  check("Garantia obrigatória exige também o anexo", !!(await submit("memA2", { _declaration_path: d2, _guarantee_description: "Motorizada" })).error);
  const { data: loan2, error: eL2 } = await submit("memA2", { _declaration_path: d2, _guarantee_description: "Motorizada", _guarantee_path: g2 });
  check("Pedido com garantia é aceite", !eL2, eL2?.message);
  const { data: l2row } = await cl.memA2.from("loans").select("interest_method, interest_rate").eq("id", loan2 as string).single();
  check("Pedido de membro guarda sempre 10% ao mês, mesmo com outra regra do grupo", l2row?.interest_method === "simples_mensal" && Number(l2row?.interest_rate) === 10);
  const { data: l1after } = await cl.memA1.from("loans").select("interest_rate").eq("id", loan1 as string).single();
  check("Todos os pedidos de membros têm 10% ao mês", Number(l1after?.interest_rate) === 10);

  // ---------- Visibilidade ----------
  const sees = async (n: string, id: string) => ((await cl[n].from("loans").select("id").eq("id", id)).data?.length ?? 0) === 1;
  check("Quem pediu e toda a direção veem o pedido", (await sees("memA1", loan1 as string)) && (await sees("dirA", loan1 as string)) && (await sees("tesA", loan1 as string)) && (await sees("secA", loan1 as string)));
  check("Outro membro e outro grupo não veem o pedido", !(await sees("memA2", loan1 as string)) && !(await sees("dirB", loan1 as string)));
  const { data: lOwner } = await owner.from("loans").select("id");
  check("AGROEI não vê empréstimos", (lOwner?.length ?? 0) === 0);
  const dl = async (n: string, p: string) => !(await cl[n].storage.from("comprovativos").download(p)).error;
  check("Diretor e Tesoureiro abrem a declaração", (await dl("dirA", d1)) && (await dl("tesA", d1)));
  check("Secretário, outro membro e outro grupo não abrem a declaração", !(await dl("secA", d1)) && !(await dl("memA2", d1)) && !(await dl("dirB", d1)));

  // ---------- Votação: 3 administradores, regra da suspensão ----------
  const vote = (n: string, id: string, approve: boolean, reason = "") => cl[n].rpc("vote_loan", { _loan_id: id, _approve: approve, _reason: reason });
  check("Membro e outro grupo não votam", !!(await vote("memA1", loan1 as string, true)).error && !!(await vote("memA2", loan1 as string, true)).error && !!(await vote("dirB", loan1 as string, true)).error);
  const { data: v1 } = await vote("dirA", loan1 as string, true);
  check("Primeiro voto passa o pedido a Em análise", v1 === "em_analise");
  check("Ninguém vota duas vezes", !!(await vote("dirA", loan1 as string, true)).error);
  const { data: v2 } = await vote("tesA", loan1 as string, true);
  const { data: l1two } = await cl.memA1.from("loans").select("status").eq("id", loan1 as string).single();
  check("Com apenas duas aprovações o empréstimo não fica aprovado", v2 === "em_analise" && l1two?.status === "em_analise");
  const { data: v3, error: eV3 } = await vote("secA", loan1 as string, true);
  check("Com Diretor, Tesoureiro e Secretário o empréstimo é aprovado", v3 === "aprovado", eV3?.message);
  const { data: votesMem } = await cl.memA1.from("loan_votes").select("id").eq("loan_id", loan1 as string);
  const { data: votesSec } = await cl.secA.from("loan_votes").select("vote").eq("loan_id", loan1 as string);
  check("Cada voto fica registado; só a direção os vê", (votesSec?.length ?? 0) === 3 && (votesMem?.length ?? 0) === 0);
  check("Pedido decidido não recebe mais votos nem é cancelado", !!(await vote("dirA", loan1 as string, false, "tarde")).error && !!(await cl.memA1.rpc("cancel_loan_request", { _loan_id: loan1 as string, _reason: "" })).error);
  const { data: aud } = await cl.dirA.from("audit_log").select("action, details").eq("entity_id", loan1 as string);
  const audOk = (aud ?? []).find((a: any) => a.action === "emprestimo_aprovado");
  check("Auditoria guarda pedido, votos e aprovação", (aud ?? []).some((a: any) => a.action === "emprestimo_pedido") && (aud ?? []).filter((a: any) => a.action === "emprestimo_voto_aprovado").length === 3 && (audOk as any)?.details?.estado_anterior === "em_analise");

  // ---------- Rejeição ----------
  check("Rejeição exige motivo", !!(await vote("secA", loan2 as string, false, " ")).error);
  const { data: vr } = await vote("dirA", loan2 as string, true);
  const { data: vr2 } = await vote("secA", loan2 as string, false, "Garantia insuficiente");
  check("Uma rejeição rejeita o pedido", vr === "em_analise" && vr2 === "rejeitado");
  const { data: l2rej } = await cl.memA2.from("loans").select("status, rejection_reason").eq("id", loan2 as string).single();
  check("O membro vê o motivo da rejeição", l2rej?.status === "rejeitado" && l2rej?.rejection_reason === "Garantia insuficiente");
  check("Pedido rejeitado não recebe mais votos", !!(await vote("tesA", loan2 as string, true)).error);
  const { data: sav } = await cl.memA2.rpc("my_savings", { _group_id: gA });
  check("Rejeição não altera o saldo", Number((sav ?? []).find((s: any) => s.scope === "individual")?.confirmed) === 0);

  // ---------- Administrador que pede ----------
  const d3 = await upload("tesA", gA), g3 = await upload("tesA", gA);
  const { data: loan3, error: eL3 } = await submit("tesA", { _declaration_path: d3, _guarantee_description: "Terreno", _guarantee_path: g3 });
  check("Administrador também pode pedir", !eL3, eL3?.message);
  check("Ninguém vota no próprio pedido", !!(await vote("tesA", loan3 as string, true)).error);
  const { data: v31 } = await vote("dirA", loan3 as string, true);
  const { data: v32 } = await vote("secA", loan3 as string, true);
  check("Sem quem pede restam 2 administradores: os 2 aprovam", v31 === "em_analise" && v32 === "aprovado");

  // ---------- Cancelamento ----------
  const d4 = await upload("memA1", gA), g4 = await upload("memA1", gA);
  const { data: loan4 } = await submit("memA1", { _declaration_path: d4, _guarantee_description: "Gado", _guarantee_path: g4 });
  check("Só quem pediu cancela", !!(await cl.dirA.rpc("cancel_loan_request", { _loan_id: loan4 as string, _reason: "" })).error && !!(await cl.memA2.rpc("cancel_loan_request", { _loan_id: loan4 as string, _reason: "" })).error);
  const { error: eCan } = await cl.memA1.rpc("cancel_loan_request", { _loan_id: loan4 as string, _reason: "Já não preciso" });
  const { data: l4 } = await cl.memA1.from("loans").select("status").eq("id", loan4 as string).single();
  check("Membro cancela o pedido antes da decisão", !eCan && l4?.status === "cancelado", eCan?.message);
  check("Pedido cancelado não recebe votos", !!(await vote("dirA", loan4 as string, true)).error);

  // ---------- Escrita direta e imutabilidade ----------
  const { error: eUpd, data: upd } = await cl.dirA.from("loans").update({ amount: 1 }).eq("id", loan1 as string).select();
  const { error: eIns } = await cl.dirA.from("loan_votes").insert({ loan_id: loan4, group_id: gA, voter_member_id: (boardA as any)[0].member_id, voter_user_id: users.dirA, vote: "aprovado" });
  check("Ninguém escreve pedidos ou votos diretamente", (!!eUpd || (upd?.length ?? 0) === 0) && !!eIns);
  const { error: eSrvUpd } = await admin.from("loans").update({ amount: 1 }).eq("id", loan1 as string);
  const { error: eSrvDel } = await admin.from("loans").delete().eq("id", loan2 as string);
  const { error: eSrvVote } = await admin.from("loan_votes").delete().eq("loan_id", loan1 as string);
  check("Nem com acesso total se alteram ou apagam pedidos e votos", !!eSrvUpd && !!eSrvDel && !!eSrvVote);

  // ---------- Grupo com um só administrador ----------
  await login("dirB");
  const dB = `${gB}/${users.dirB}/emprestimos/${crypto.randomUUID()}.pdf`;
  await cl.dirB.storage.from("comprovativos").upload(dB, PDF, { contentType: "application/pdf" }); uploaded.push(dB);
  const { error: eSolo } = await cl.dirB.rpc("submit_loan_request", { _group_id: gB, _amount: 100, _term_months: 1, _purpose: "Teste solo", _declaration_path: dB } as any);
  check("Sem nenhum outro membro ativo para votar, o pedido é recusado", !!eSolo);

  // ---------- Entrega confirmada pelo Tesoureiro e plano de prestações ----------
  const disburse = (n: string, id: string, date = "2026-12-01", first = "2027-01-01") =>
    cl[n].rpc("disburse_loan", { _loan_id: id, _disbursement_date: date, _first_installment_date: first });
  check("Só o Tesoureiro confirma a entrega",
    !!(await disburse("dirA", loan3 as string)).error && !!(await disburse("secA", loan3 as string)).error &&
    !!(await disburse("memA1", loan3 as string)).error && !!(await disburse("dirB", loan3 as string)).error);
  check("Entrega futura e primeira prestação inválida são recusadas",
    !!(await disburse("tesA", loan3 as string, "2099-01-01", "2099-02-01")).error &&
    !!(await disburse("tesA", loan3 as string, "2026-12-01", "2026-12-01")).error);
  const { data: delivery3, error: eDelivery } = await disburse("tesA", loan3 as string);
  check("Tesoureiro confirma a entrega sem comprovativo", !eDelivery && !!delivery3, eDelivery?.message);
  const { data: deliveryRow3 } = await cl.tesA.from("loan_disbursements").select("amount, interest_total, total_due").eq("loan_id", loan3 as string).single();
  check("10% ao mês sobre 5.000 MT em 6 meses gera 3.000 MT de juros e 8.000 MT no total",
    Number(deliveryRow3?.amount) === 5000 && Number(deliveryRow3?.interest_total) === 3000 && Number(deliveryRow3?.total_due) === 8000);
  const { data: plan3 } = await cl.tesA.from("loan_installments").select("installment_number, due_date, principal_amount, interest_amount, total_amount").eq("loan_id", loan3 as string).order("installment_number");
  check("Plano tem 6 prestações mensais e conserva o capital com arredondamento na última",
    plan3?.length === 6 && Math.round(plan3.reduce((s, p) => s + Number(p.principal_amount) * 100, 0)) === 500000 &&
    Number(plan3[0]?.principal_amount) === 833.33 && Number(plan3[5]?.principal_amount) === 833.35 &&
    Math.round(plan3.reduce((s, p) => s + Number(p.interest_amount) * 100, 0)) === 300000);
  check("Vencimentos começam na data escolhida e seguem mensalmente",
    plan3?.[0]?.due_date === "2027-01-01" && plan3?.[5]?.due_date === "2027-06-01");
  const { data: loan3After } = await cl.tesA.from("loans").select("status").eq("id", loan3 as string).single();
  check("Empréstimo entregue passa a Desembolsado e não pode ser entregue duas vezes",
    loan3After?.status === "desembolsado" && !!(await disburse("tesA", loan3 as string)).error);
  const planVisible = async (n: string, table: "loan_disbursements" | "loan_installments") =>
    ((await cl[n].from(table).select("id").eq("loan_id", loan3 as string)).data?.length ?? 0) > 0;
  check("Mutuário, Diretor e Tesoureiro veem entrega e plano",
    (await planVisible("tesA", "loan_disbursements")) && (await planVisible("dirA", "loan_disbursements")) && (await planVisible("tesA", "loan_installments")));
  check("Secretário, outro membro, outro grupo e AGROEI não veem dados financeiros do plano",
    !(await planVisible("secA", "loan_disbursements")) && !(await planVisible("memA1", "loan_installments")) &&
    !(await planVisible("dirB", "loan_disbursements")) &&
    ((await owner.from("loan_installments").select("id")).data?.length ?? 0) === 0);
  const { error: ePlanUpdate } = await admin.from("loan_installments").update({ interest_amount: 0 }).eq("loan_id", loan3 as string);
  const { error: eDeliveryDelete } = await admin.from("loan_disbursements").delete().eq("loan_id", loan3 as string);
  check("Entrega e prestações são imutáveis mesmo com acesso total", !!ePlanUpdate && !!eDeliveryDelete);
  const { data: audDelivery } = await cl.dirA.from("audit_log").select("action").eq("entity_id", loan3 as string).eq("action", "emprestimo_desembolsado");
  check("Entrega fica registada na Atividade", (audDelivery?.length ?? 0) === 1);

  const approvedWithMethod = async (n: string, method: "simples_mensal" | "sobre_saldo") => {
    await setRules("dirA", 7, true, method, 10);
    const declaration = await upload(n, gA), guarantee = await upload(n, gA);
    const { data: id, error } = await submit(n, { _declaration_path: declaration, _guarantee_description: "Garantia " + method, _guarantee_path: guarantee });
    if (error) throw error;
    await vote("dirA", id as string, true); await vote("tesA", id as string, true); await vote("secA", id as string, true);
    return id as string;
  };
  const loanSimple = await approvedWithMethod("memA1", "sobre_saldo");
  const { error: eSimple } = await disburse("tesA", loanSimple);
  const { data: simplePlan } = await cl.tesA.from("loan_installments").select("interest_amount, total_amount").eq("loan_id", loanSimple);
  check("Mesmo que o grupo escolha outro método, o membro paga 500 MT de juros por mês (3.000 MT em 6 meses)",
    !eSimple && simplePlan?.length === 6 && simplePlan.every((p) => Number(p.interest_amount) === 500) &&
    simplePlan.reduce((s, p) => s + Number(p.interest_amount), 0) === 3000, eSimple?.message);

  // ---------- Renovação sobre capital + juros por pagar (AGROEI 04/12) ----------
  const borrower = cl["memA1"], treasurer = cl["tesA"];
  if (!borrower || !treasurer) throw new Error("Contas de teste indisponíveis.");
  const renewalDeclaration = await upload("memA1", gA), renewalGuarantee = await upload("memA1", gA);
  const { data: renewalLoan, error: renewalError } = await submit("memA1", {
    _amount: 1000, _term_months: 1, _purpose: "Teste renovação total AGROEI",
    _declaration_path: renewalDeclaration, _guarantee_description: "Garantia de teste", _guarantee_path: renewalGuarantee,
  });
  if (renewalError || typeof renewalLoan !== "string") throw renewalError ?? new Error("Pedido não criado.");
  await vote("dirA", renewalLoan, true); await vote("tesA", renewalLoan, true); await vote("secA", renewalLoan, true);
  const now = new Date();
  const monthDate = (offset: number, day = 1) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, day)).toISOString().slice(0, 10);
  const { error: renewalDeliveryError } = await disburse("tesA", renewalLoan, monthDate(-3), monthDate(-2));
  if (renewalDeliveryError) throw renewalDeliveryError;
  const { data: debtBefore, error: debtError } = await borrower.rpc("loan_balance", { _loan_id: renewalLoan });
  const before = debtBefore?.[0];
  check("Renova 1.100 MT para 1.210 MT e depois 1.331 MT incluindo juros não pagos",
    !debtError && Number(before?.principal_due) === 1000 && Number(before?.interest_due) === 331 && before?.renewals === 2);
  const paymentReceipt = await upload("memA1", gA);
  const { data: renewalPayment, error: paymentError } = await borrower.rpc("submit_loan_payment", {
    _loan_id: renewalLoan, _amount: 50, _payment_date: monthDate(-1, 15), _channel: "mpesa",
    _payment_account_id: null, _transaction_ref: "RENOV-" + tag, _receipt_path: paymentReceipt, _notes: "Teste parcial",
  });
  if (paymentError || typeof renewalPayment !== "string") throw paymentError ?? new Error("Pagamento não criado.");
  const { data: debtPending } = await borrower.rpc("loan_balance", { _loan_id: renewalLoan });
  check("Pagamento pendente não reduz dívida de 1.331 MT", Number(debtPending?.[0]?.interest_due) === 331);
  const { error: reviewError } = await treasurer.rpc("review_loan_payment", { _payment_id: renewalPayment, _approve: true, _reason: "" });
  const { data: debtAfter } = await borrower.rpc("loan_balance", { _loan_id: renewalLoan });
  const after = debtAfter?.[0];
  check("Pagamento de 50 MT abate juros primeiro; renovação seguinte usa 1.160 MT e totaliza 1.276 MT",
    !reviewError && Number(after?.principal_due) === 1000 && Number(after?.interest_due) === 276 && after?.renewals === 2);
  const foreign = cl["dirB"], platform = cl["owner"], secretary = cl["secA"];
  if (!foreign || !platform || !secretary) throw new Error("Contas de segurança indisponíveis.");
  check("Outro grupo, AGROEI e Secretário não consultam dívida pela função pública",
    !!(await foreign.rpc("loan_balance", { _loan_id: renewalLoan })).error &&
    !!(await platform.rpc("loan_balance", { _loan_id: renewalLoan })).error &&
    !!(await secretary.rpc("loan_balance", { _loan_id: renewalLoan })).error);
  check("Membro não chama cálculo interno sem verificação de acesso",
    !!(await borrower.rpc("_loan_balance", { _loan_id: renewalLoan, _as_of: monthDate(0) })).error);
  const browserScript = process.env["LOAN_RENEWAL_BROWSER_SCRIPT"];
  if (browserScript) {
    execFileSync("python3", [browserScript], { stdio: "inherit", env: {
      ...process.env, RENEWAL_TEST_EMAIL: mail("memA1"), RENEWAL_TEST_PASSWORD: PW, RENEWAL_TEST_GROUP: gA,
    } });
    check("Navegador mostra dívida de 1.276 MT e juros de 276 MT após pagamento aprovado", true);
  }

  // ---------- Depósito registado pelo Tesoureiro para quem não tem Android ----------
  const { data: targetMember } = await cl.dirA.from("group_members").select("id").eq("user_id", users.memA1).single();
  const { data: collectiveFixture, error: eCollective } = await admin.from("collective_profiles").insert({ group_id: gA, name: "Família Teste", relation_type: "familia", created_by: users.dirA }).select("id").single();
  const collectiveId = collectiveFixture?.id;
  check("Preparação fictícia cria perfil coletivo para depósito assistido", !eCollective && !!collectiveId, eCollective?.message);
  const assisted = (n: string, over: Record<string, unknown>) => cl[n].rpc("submit_member_deposit", {
    _group_id: gA, _member_id: targetMember!.id, _collective_profile_id: null, _amount: 750,
    _deposit_date: "2026-12-01", _channel: "mpesa", _payment_account_id: null,
    _transaction_ref: "ASSIST-" + tag, _receipt_path: "", _notes: "Sem Android", ...over,
  } as any);
  check("Só o Tesoureiro regista depósito em nome de outro membro",
    !!(await assisted("dirA", {})).error && !!(await assisted("secA", {})).error && !!(await assisted("memA1", {})).error);
  check("Depósito assistido exige comprovativo", !!(await assisted("tesA", {})).error);
  const assistedReceipt = await upload("tesA", gA);
  const { data: assistedId, error: eAssisted } = await assisted("tesA", { _receipt_path: assistedReceipt });
  check("Tesoureiro escolhe o membro e regista valor, canal, referência e comprovativo", !eAssisted && !!assistedId, eAssisted?.message);
  const { data: assistedRow } = await cl.memA1.from("deposits").select("status, amount, submitted_by").eq("id", assistedId as string).single();
  check("Membro vê o depósito feito em seu nome, ainda pendente",
    assistedRow?.status === "pendente" && Number(assistedRow?.amount) === 750 && assistedRow?.submitted_by === users.tesA);
  check("Membro abre o comprovativo enviado pelo Tesoureiro; outro membro não abre",
    await dl("memA1", assistedReceipt) && !(await dl("memA2", assistedReceipt)));
  check("Tesoureiro não valida o próprio registo havendo outro administrador financeiro",
    !!(await cl.tesA.rpc("review_deposit", { _deposit_id: assistedId as string, _approve: true, _reason: "" })).error);
  const { error: eAssistReview } = await cl.dirA.rpc("review_deposit", { _deposit_id: assistedId as string, _approve: true, _reason: "" });
  const { data: assistedSavings } = await cl.memA1.rpc("my_savings", { _group_id: gA });
  check("Depósito assistido segue a validação normal e credita 750 MT após aprovação",
    !eAssistReview && Number((assistedSavings ?? []).find((s: any) => s.scope === "individual")?.confirmed) === 750, eAssistReview?.message);
  const collectiveReceipt = await upload("tesA", gA);
  const { data: assistedCollective, error: eAssistCollective } = await assisted("tesA", {
    _member_id: null, _collective_profile_id: collectiveId as string, _transaction_ref: "ASSIST-C-" + tag, _receipt_path: collectiveReceipt,
  });
  const { data: assistedCollectiveRow } = await cl.tesA.from("deposits").select("collective_profile_id, status").eq("id", assistedCollective as string).single();
  check("Tesoureiro também escolhe um perfil coletivo como destino",
    !eAssistCollective && assistedCollectiveRow?.collective_profile_id === collectiveId && assistedCollectiveRow?.status === "pendente", eAssistCollective?.message);
  check("Depósito assistido recusa dois destinos ao mesmo tempo",
    !!(await assisted("tesA", { _collective_profile_id: collectiveId as string, _receipt_path: assistedReceipt })).error);
} catch (e) { check("Execução sem erros", false, String((e as Error).message ?? e)); }
finally {
  if (uploaded.length) await admin.storage.from("comprovativos").remove(uploaded);
  for (const g of groupIds) await admin.rpc("purge_test_group_finance", { _group_id: g });
  if (groupIds.length) {
    for (const t of ["group_loan_settings", "audit_log", "admin_role_history", "group_events", "collective_profile_request_votes", "collective_profile_request_members", "collective_profile_requests", "group_terms_responses", "member_onboarding", "member_cycle_votes", "group_term_suggestions", "group_terms_versions", "member_beneficiary_history", "member_beneficiaries", "member_status_request_votes", "member_status_requests", "group_member_roles", "member_private_data", "group_members", "collective_profiles"]) await admin.from(t).delete().in("group_id", groupIds);
    await admin.from("groups").delete().in("id", groupIds);
  }
  for (const id of Object.values(users)) await admin.auth.admin.deleteUser(id);
  const { data: left } = await admin.from("groups").select("id").in("id", groupIds.length ? groupIds : ["00000000-0000-0000-0000-000000000000"]);
  results.push(`Limpeza: grupos de teste restantes=${left?.length ?? 0}`);
}
console.log(results.join("\n")); console.log(`\nTOTAL: ${pass} PASS, ${fail} FAIL`);
