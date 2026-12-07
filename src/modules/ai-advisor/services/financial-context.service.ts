import { Injectable } from '@nestjs/common';
import { InvoiceService } from '../../credit-cards/services/invoice.service';
import { BankAccountsRepository } from '../../../shared/database/repositories/bank-accounts.repositories';
import { CategoriesRepository } from '../../../shared/database/repositories/categories.repositories';
import { CreditCardTransactionsRepository } from '../../../shared/database/repositories/credit-card-transactions.repositories';
import { CreditCardsRepository } from '../../../shared/database/repositories/credit-cards.repositories';
import { TransactionsRepository } from '../../../shared/database/repositories/transactions.repositories';

const FINANCIAL_CONTEXT_MONTHS = 12;
const PROJECTION_MONTHS = 3;
const DUPLICATE_WINDOW_DAYS = 3;

@Injectable()
export class FinancialContextService {
  constructor(
    private readonly bankAccountsRepo: BankAccountsRepository,
    private readonly transactionsRepo: TransactionsRepository,
    private readonly categoriesRepo: CategoriesRepository,
    private readonly creditCardsRepo: CreditCardsRepository,
    private readonly creditCardTransactionsRepo: CreditCardTransactionsRepository,
    private readonly invoiceService: InvoiceService,
  ) {}

  async getBankAccounts(userId: string) {
    const today = new Date();
    today.setHours(23, 59, 59, 999);

    const accounts = await this.bankAccountsRepo.findMany({
      where: { userId },
      include: {
        sourceTransactions: {
          select: { type: true, value: true, date: true },
        },
        destinationTransactions: {
          select: { type: true, value: true, date: true },
        },
      },
    });

    return accounts.map((account) => {
      const sourceBalance = account.sourceTransactions
        .filter((t) => new Date(t.date) <= today)
        .reduce((acc, t) => {
          if (t.type === 'INCOME') return acc + t.value;
          if (t.type === 'EXPENSE') return acc - t.value;
          if (t.type === 'TRANSFER') return acc - t.value;
          return acc;
        }, 0);

      const destinationBalance = account.destinationTransactions
        .filter((t) => new Date(t.date) <= today)
        .reduce((acc, t) => {
          if (t.type === 'TRANSFER') return acc + t.value;
          return acc;
        }, 0);

      const currentBalance =
        account.initialBalance + sourceBalance + destinationBalance;

      return {
        name: account.name,
        type: account.type,
        currentBalance,
      };
    });
  }

  async getTransactions(
    userId: string,
    month: number,
    year: number,
    type?: 'INCOME' | 'EXPENSE' | 'TRANSFER',
  ) {
    const [transactions, categories] = await Promise.all([
      this.transactionsRepo.findMany({
        where: {
          userId,
          type: type ?? undefined,
          date: {
            gte: new Date(Date.UTC(year, month - 1, 1)),
            lt: new Date(Date.UTC(year, month, 1)),
          },
        },
        select: {
          name: true,
          value: true,
          type: true,
          date: true,
          categoryId: true,
          creditCardId: true,
        },
        orderBy: { date: 'desc' },
      }),
      this.categoriesRepo.findMany({
        where: { userId },
        select: { id: true, name: true },
      }),
    ]);

    const categoryNameById = new Map(categories.map((c) => [c.id, c.name]));

    return transactions.map((t) => ({
      name: t.name,
      value: t.value,
      type: t.type,
      date: t.date,
      category: (t.categoryId && categoryNameById.get(t.categoryId)) || null,
      isCreditCardInvoicePayment: t.creditCardId !== null,
    }));
  }

  async getCreditCardTransactions(
    userId: string,
    month: number,
    year: number,
    creditCardId?: string,
  ) {
    const [transactions, categories] = await Promise.all([
      this.creditCardTransactionsRepo.findMany({
        where: {
          userId,
          creditCardId: creditCardId ?? undefined,
          date: {
            gte: new Date(Date.UTC(year, month - 1, 1)),
            lt: new Date(Date.UTC(year, month, 1)),
          },
        },
        select: {
          name: true,
          value: true,
          date: true,
          installments: true,
          currentInstallment: true,
          categoryId: true,
          creditCard: { select: { name: true } },
        },
        orderBy: { date: 'desc' },
      }),
      this.categoriesRepo.findMany({
        where: { userId },
        select: { id: true, name: true },
      }),
    ]);

    const categoryNameById = new Map(categories.map((c) => [c.id, c.name]));

    return transactions.map((t) => ({
      name: t.name,
      value: t.value,
      date: t.date,
      installments: t.installments,
      currentInstallment: t.currentInstallment,
      category: (t.categoryId && categoryNameById.get(t.categoryId)) || null,
      creditCard: t.creditCard.name,
    }));
  }

  async getCreditCards(userId: string) {
    const [cards, categories] = await Promise.all([
      this.creditCardsRepo.findMany({
        where: { userId },
        select: {
          id: true,
          name: true,
          limit: true,
          closingDay: true,
          dueDay: true,
        },
      }),
      this.categoriesRepo.findMany({
        where: { userId },
        select: { id: true, name: true },
      }),
    ]);

    const categoryNameById = new Map(categories.map((c) => [c.id, c.name]));

    return Promise.all(
      cards.map(async (card) => {
        const { transactions } =
          await this.invoiceService.getCurrentInvoiceTransactions(
            userId,
            card.id,
            card.closingDay,
          );

        const currentInvoiceTotal = transactions.reduce(
          (sum, t) => sum + t.value,
          0,
        );
        const { usedLimit, futureTotal } =
          await this.invoiceService.getOpenChargeTotals(
            userId,
            card.id,
            card.closingDay,
          );

        return {
          name: card.name,
          limit: card.limit,
          closingDay: card.closingDay,
          dueDay: card.dueDay,
          currentInvoiceTotal,
          futureInvoiceTotal: futureTotal,
          availableLimit: card.limit - usedLimit,
          transactions: transactions.map((t) => ({
            name: t.name,
            value: t.value,
            date: t.date,
            installments: t.installments,
            currentInstallment: t.currentInstallment,
            category:
              (t.categoryId && categoryNameById.get(t.categoryId)) || null,
          })),
        };
      }),
    );
  }

  async getCategories(userId: string) {
    return this.categoriesRepo.findMany({
      where: { userId },
      select: {
        name: true,
        type: true,
        icon: true,
        estimatedValue: true,
      },
    });
  }

  async getMonthlyTrend(userId: string, months = FINANCIAL_CONTEXT_MONTHS) {
    const now = new Date();

    const periods = Array.from({ length: months }, (_, i) => {
      const date = new Date(
        Date.UTC(now.getFullYear(), now.getMonth() - (months - 1 - i), 1),
      );
      return { month: date.getUTCMonth() + 1, year: date.getUTCFullYear() };
    });

    const results = await Promise.all(
      periods.map(async ({ month, year }) => {
        const [transactions, creditCardTransactions] = await Promise.all([
          this.transactionsRepo.findMany({
            where: {
              userId,
              date: {
                gte: new Date(Date.UTC(year, month - 1, 1)),
                lt: new Date(Date.UTC(year, month, 1)),
              },
              type: { in: ['INCOME', 'EXPENSE'] },
            },
            select: { value: true, type: true, creditCardId: true },
          }),
          this.creditCardTransactionsRepo.findMany({
            where: {
              userId,
              date: {
                gte: new Date(Date.UTC(year, month - 1, 1)),
                lt: new Date(Date.UTC(year, month, 1)),
              },
            },
            select: { value: true },
          }),
        ]);

        const income = transactions
          .filter((t) => t.type === 'INCOME')
          .reduce((sum, t) => sum + t.value, 0);
        const accountExpense = transactions
          .filter((t) => t.type === 'EXPENSE' && t.creditCardId === null)
          .reduce((sum, t) => sum + t.value, 0);
        const creditCardExpense = creditCardTransactions.reduce(
          (sum, t) => sum + t.value,
          0,
        );
        const expense = accountExpense + creditCardExpense;

        return {
          month,
          year,
          income,
          expense,
          accountExpense,
          creditCardExpense,
        };
      }),
    );

    return results;
  }

  async buildContext(
    userId: string,
    month: number,
    year: number,
  ): Promise<string> {
    const brl = (v: number) =>
      v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

    const monthName = new Date(Date.UTC(year, month - 1, 1)).toLocaleString(
      'pt-BR',
      { month: 'long', timeZone: 'UTC' },
    );

    const [accounts, creditCards, history, openInstallments] =
      await Promise.all([
        this.getBankAccounts(userId),
        this.getCreditCards(userId),
        this.getFinancialHistory(userId, month, year, FINANCIAL_CONTEXT_MONTHS),
        this.getOpenInstallments(userId, month, year),
      ]);

    const transactions = history.filter(
      (transaction) =>
        transaction.date.getUTCMonth() + 1 === month &&
        transaction.date.getUTCFullYear() === year,
    );

    // Credit card transactions come directly from getCreditCards (already filtered by invoice period)
    const allCcTransactions = creditCards.flatMap((c) =>
      c.transactions.map((t) => ({ ...t, creditCard: c.name })),
    );

    const totalIncome = transactions
      .filter((t) => t.type === 'INCOME' && t.source === 'BANK_ACCOUNT')
      .reduce((s, t) => s + t.value, 0);
    const totalAccountExpense = transactions
      .filter(
        (t) =>
          t.type === 'EXPENSE' &&
          t.source === 'BANK_ACCOUNT' &&
          !t.isCreditCardInvoicePayment,
      )
      .reduce((s, t) => s + t.value, 0);
    const totalCreditCardExpense = transactions
      .filter((t) => t.source === 'CREDIT_CARD')
      .reduce((s, t) => s + t.value, 0);
    const totalExpense = totalAccountExpense + totalCreditCardExpense;
    const totalInvoicePayments = transactions
      .filter((t) => t.isCreditCardInvoicePayment)
      .reduce((s, t) => s + t.value, 0);
    const totalCcExpense = creditCards.reduce(
      (s, c) => s + c.currentInvoiceTotal,
      0,
    );

    const categoryBreakdown = this.buildCategoryBreakdown(transactions);
    const trend = this.buildMonthlyTrend(
      history,
      month,
      year,
      FINANCIAL_CONTEXT_MONTHS,
    );
    const topSpendingItems = this.buildSpendingByItem(history);
    const duplicateCandidates = this.findDuplicateCandidates(history);
    const installmentCommitments =
      this.buildInstallmentCommitments(openInstallments);
    const projection = this.buildProjection(
      trend,
      installmentCommitments,
      month,
      year,
    );

    const lines: string[] = [
      `=== CONTEXTO FINANCEIRO — ${monthName.toUpperCase()} ${year} ===`,
      '',
      '--- CONTAS BANCÁRIAS ---',
    ];

    if (accounts.length === 0) {
      lines.push('Nenhuma conta cadastrada.');
    } else {
      for (const a of accounts) {
        lines.push(
          `${a.name} (${a.type}): saldo atual ${brl(a.currentBalance)}`,
        );
      }
      const totalBalance = accounts.reduce((s, a) => s + a.currentBalance, 0);
      lines.push(`Total em contas: ${brl(totalBalance)}`);
    }

    lines.push('', '--- CARTÕES DE CRÉDITO ---');
    if (creditCards.length === 0) {
      lines.push('Nenhum cartão cadastrado.');
    } else {
      for (const c of creditCards) {
        lines.push(
          `${c.name}: limite ${brl(c.limit)} | fatura atual ${brl(c.currentInvoiceTotal)} | lançamentos futuros ${brl(c.futureInvoiceTotal)} | disponível ${brl(c.availableLimit)} (o disponível já desconta a fatura atual e as parcelas futuras) | fecha dia ${c.closingDay} (compras neste dia já vão para a próxima fatura) | vence dia ${c.dueDay} (o saldo da conta só é debitado neste dia)`,
        );
      }
    }

    lines.push('', `--- VISÃO CONSOLIDADA — ${monthName}/${year} ---`);
    lines.push(
      `Receitas: ${brl(totalIncome)} | Despesas fora do cartão: ${brl(totalAccountExpense)} | Compras no cartão: ${brl(totalCreditCardExpense)} | Despesas totais: ${brl(totalExpense)} | Resultado: ${brl(totalIncome - totalExpense)}`,
    );
    if (totalInvoicePayments > 0) {
      lines.push(
        `Pagamentos de fatura no período: ${brl(totalInvoicePayments)} (movimentação de quitação, não somada novamente às despesas para evitar duplicidade).`,
      );
    }
    if (transactions.length > 0) {
      for (const t of transactions) {
        const cat = t.category ? ` [${t.category}]` : '';
        const origin =
          t.source === 'CREDIT_CARD'
            ? `cartão ${t.creditCard}`
            : t.isCreditCardInvoicePayment
              ? 'pagamento de fatura'
              : 'conta';
        const inst =
          t.source === 'CREDIT_CARD' && t.installments > 1
            ? ` (${t.currentInstallment}/${t.installments}x)`
            : '';
        const sign =
          t.type === 'INCOME' ? '+' : t.type === 'TRANSFER' ? '↔' : '-';
        lines.push(
          `  ${sign} ${brl(t.value)} — ${t.name}${cat}${inst} (${origin})`,
        );
      }
    } else {
      lines.push('Nenhum lançamento no mês.');
    }

    lines.push('', '--- COMPRAS NO CARTÃO DE CRÉDITO (fatura atual) ---');
    lines.push(`Total: ${brl(totalCcExpense)}`);
    if (allCcTransactions.length > 0) {
      for (const t of allCcTransactions) {
        const cat = t.category ? ` [${t.category}]` : '';
        const inst =
          t.installments > 1
            ? ` (${t.currentInstallment}/${t.installments}x)`
            : '';
        lines.push(
          `  - ${brl(t.value)} — ${t.name}${cat}${inst} (${t.creditCard})`,
        );
      }
    } else {
      lines.push('Nenhuma compra na fatura atual.');
    }

    lines.push('', '--- GASTOS POR CATEGORIA ---');
    if (categoryBreakdown.length > 0) {
      for (const c of categoryBreakdown) {
        lines.push(`  ${c.category}: ${brl(c.total)}`);
      }
    } else {
      lines.push('Sem dados.');
    }

    lines.push(
      '',
      `--- ITENS COM MAIOR GASTO NOS ÚLTIMOS ${FINANCIAL_CONTEXT_MONTHS} MESES ---`,
    );
    if (topSpendingItems.length > 0) {
      for (const item of topSpendingItems.slice(0, 10)) {
        lines.push(
          `  ${item.name}: ${brl(item.total)} em ${item.occurrences} lançamento(s) | média ${brl(item.average)}`,
        );
      }
    } else {
      lines.push('Sem despesas no período.');
    }

    lines.push('', '--- PARCELAMENTOS EM ABERTO ---');
    if (installmentCommitments.length > 0) {
      for (const installment of installmentCommitments) {
        lines.push(
          `  ${installment.name} (${installment.creditCard}): parcela atual ${installment.currentInstallment}/${installment.installments} de ${brl(installment.installmentValue)} | faltam ${installment.remainingInstallments} parcela(s), incluindo a atual | saldo restante ${brl(installment.remainingValue)} | última prevista em ${installment.lastInstallmentDate.toLocaleDateString('pt-BR', { timeZone: 'UTC' })}`,
        );
      }
    } else {
      lines.push('Nenhum parcelamento em aberto identificado no período.');
    }

    lines.push('', '--- POSSÍVEIS LANÇAMENTOS DUPLICADOS ---');
    if (duplicateCandidates.length > 0) {
      lines.push(
        'Os grupos abaixo são apenas candidatos e devem ser conferidos antes de qualquer exclusão:',
      );
      for (const duplicate of duplicateCandidates.slice(0, 10)) {
        lines.push(
          `  ${duplicate.name}: ${brl(duplicate.value)} repetido ${duplicate.occurrences} vezes entre ${duplicate.firstDate.toLocaleDateString('pt-BR', { timeZone: 'UTC' })} e ${duplicate.lastDate.toLocaleDateString('pt-BR', { timeZone: 'UTC' })} | origens: ${duplicate.origins.join(', ')}`,
        );
      }
    } else {
      lines.push('Nenhum candidato forte a duplicidade encontrado.');
    }

    lines.push(
      '',
      `--- HISTÓRICO MENSAL CONSOLIDADO (últimos ${FINANCIAL_CONTEXT_MONTHS} meses) ---`,
    );
    for (const t of trend) {
      const mn = new Date(Date.UTC(t.year, t.month - 1, 1)).toLocaleString(
        'pt-BR',
        { month: 'long', timeZone: 'UTC' },
      );
      lines.push(
        `${mn}/${t.year}: receitas ${brl(t.income)} | despesas fora do cartão ${brl(t.accountExpense)} | cartão ${brl(t.creditCardExpense)} | despesas totais ${brl(t.expense)} | resultado ${brl(t.income - t.expense)}`,
      );
    }

    lines.push(
      '',
      `--- PROJEÇÃO PARA OS PRÓXIMOS ${PROJECTION_MONTHS} MESES ---`,
      `Base histórica: média dos ${projection.baseMonths} meses concluídos anteriores a ${monthName}/${year}. A projeção usa a média histórica e nunca considera no cartão um valor menor que as parcelas já contratadas.`,
      `Médias mensais: receitas ${brl(projection.averageIncome)} | despesas fora do cartão ${brl(projection.averageAccountExpense)} | cartão ${brl(projection.averageCreditCardExpense)}.`,
    );
    for (const period of projection.periods) {
      const projectedMonthName = new Date(
        Date.UTC(period.year, period.month - 1, 1),
      ).toLocaleString('pt-BR', { month: 'long', timeZone: 'UTC' });
      lines.push(
        `${projectedMonthName}/${period.year}: receitas estimadas ${brl(period.income)} | despesas estimadas ${brl(period.expense)} | parcelas já contratadas ${brl(period.committedInstallments)} | resultado estimado ${brl(period.result)}`,
      );
    }

    lines.push(
      '',
      `--- TODOS OS LANÇAMENTOS DOS ÚLTIMOS ${FINANCIAL_CONTEXT_MONTHS} MESES ---`,
    );
    if (history.length === 0) {
      lines.push('Nenhum lançamento no período.');
    } else {
      for (const t of history) {
        const date = t.date.toLocaleDateString('pt-BR', { timeZone: 'UTC' });
        const cat = t.category ? ` [${t.category}]` : '';
        const origin =
          t.source === 'CREDIT_CARD'
            ? `cartão ${t.creditCard}`
            : t.isCreditCardInvoicePayment
              ? 'pagamento de fatura'
              : 'conta';
        const inst =
          t.source === 'CREDIT_CARD' && t.installments > 1
            ? ` (${t.currentInstallment}/${t.installments}x)`
            : '';
        lines.push(
          `  ${date} | ${t.type} | ${brl(t.value)} | ${t.name}${cat}${inst} | ${origin}`,
        );
      }
    }

    lines.push('', '=== FIM DO CONTEXTO ===');
    return lines.join('\n');
  }

  async getCategoryBreakdown(userId: string, month: number, year: number) {
    const [transactions, creditCardTransactions, categories] =
      await Promise.all([
        this.transactionsRepo.findMany({
          where: {
            userId,
            type: 'EXPENSE',
            creditCardId: null,
            date: {
              gte: new Date(Date.UTC(year, month - 1, 1)),
              lt: new Date(Date.UTC(year, month, 1)),
            },
          },
          select: { value: true, categoryId: true },
        }),
        this.creditCardTransactionsRepo.findMany({
          where: {
            userId,
            date: {
              gte: new Date(Date.UTC(year, month - 1, 1)),
              lt: new Date(Date.UTC(year, month, 1)),
            },
          },
          select: { value: true, categoryId: true },
        }),
        this.categoriesRepo.findMany({
          where: { userId },
          select: { id: true, name: true },
        }),
      ]);

    const categoryNameById = new Map(categories.map((c) => [c.id, c.name]));

    const breakdown: Record<string, number> = {};
    for (const t of [...transactions, ...creditCardTransactions]) {
      const categoryName =
        (t.categoryId && categoryNameById.get(t.categoryId)) || 'Sem categoria';
      breakdown[categoryName] = (breakdown[categoryName] ?? 0) + t.value;
    }

    return Object.entries(breakdown)
      .map(([category, total]) => ({ category, total }))
      .sort((a, b) => b.total - a.total);
  }

  private async getFinancialHistory(
    userId: string,
    month: number,
    year: number,
    months: number,
  ) {
    const start = new Date(Date.UTC(year, month - months, 1));
    const end = new Date(Date.UTC(year, month, 1));

    const [transactions, creditCardTransactions, categories] =
      await Promise.all([
        this.transactionsRepo.findMany({
          where: { userId, date: { gte: start, lt: end } },
          select: {
            name: true,
            value: true,
            type: true,
            date: true,
            categoryId: true,
            creditCardId: true,
          },
        }),
        this.creditCardTransactionsRepo.findMany({
          where: { userId, date: { gte: start, lt: end } },
          select: {
            name: true,
            value: true,
            date: true,
            installments: true,
            currentInstallment: true,
            installmentGroupId: true,
            categoryId: true,
            creditCard: { select: { name: true } },
          },
        }),
        this.categoriesRepo.findMany({
          where: { userId },
          select: { id: true, name: true },
        }),
      ]);

    const categoryNameById = new Map(categories.map((c) => [c.id, c.name]));

    return [
      ...transactions.map((transaction) => ({
        ...transaction,
        source: 'BANK_ACCOUNT' as const,
        category:
          (transaction.categoryId &&
            categoryNameById.get(transaction.categoryId)) ||
          null,
        isCreditCardInvoicePayment: transaction.creditCardId !== null,
        creditCard: null,
        installments: 1,
        currentInstallment: 1,
        installmentGroupId: null,
      })),
      ...creditCardTransactions.map((transaction) => ({
        ...transaction,
        type: 'EXPENSE' as const,
        source: 'CREDIT_CARD' as const,
        category:
          (transaction.categoryId &&
            categoryNameById.get(transaction.categoryId)) ||
          null,
        isCreditCardInvoicePayment: false,
        creditCard: transaction.creditCard.name,
        creditCardId: null,
      })),
    ].sort((a, b) => b.date.getTime() - a.date.getTime());
  }

  private buildCategoryBreakdown(
    transactions: Awaited<
      ReturnType<FinancialContextService['getFinancialHistory']>
    >,
  ) {
    const breakdown: Record<string, number> = {};

    for (const transaction of transactions) {
      if (
        transaction.type !== 'EXPENSE' ||
        transaction.isCreditCardInvoicePayment
      ) {
        continue;
      }

      const category = transaction.category || 'Sem categoria';
      breakdown[category] = (breakdown[category] ?? 0) + transaction.value;
    }

    return Object.entries(breakdown)
      .map(([category, total]) => ({ category, total }))
      .sort((a, b) => b.total - a.total);
  }

  private buildMonthlyTrend(
    history: Awaited<
      ReturnType<FinancialContextService['getFinancialHistory']>
    >,
    month: number,
    year: number,
    months: number,
  ) {
    return Array.from({ length: months }, (_, index) => {
      const period = new Date(Date.UTC(year, month - months + index, 1));
      const periodMonth = period.getUTCMonth() + 1;
      const periodYear = period.getUTCFullYear();
      const transactions = history.filter(
        (transaction) =>
          transaction.date.getUTCMonth() + 1 === periodMonth &&
          transaction.date.getUTCFullYear() === periodYear,
      );
      const income = transactions
        .filter(
          (transaction) =>
            transaction.type === 'INCOME' &&
            transaction.source === 'BANK_ACCOUNT',
        )
        .reduce((sum, transaction) => sum + transaction.value, 0);
      const accountExpense = transactions
        .filter(
          (transaction) =>
            transaction.type === 'EXPENSE' &&
            transaction.source === 'BANK_ACCOUNT' &&
            !transaction.isCreditCardInvoicePayment,
        )
        .reduce((sum, transaction) => sum + transaction.value, 0);
      const creditCardExpense = transactions
        .filter((transaction) => transaction.source === 'CREDIT_CARD')
        .reduce((sum, transaction) => sum + transaction.value, 0);

      return {
        month: periodMonth,
        year: periodYear,
        income,
        accountExpense,
        creditCardExpense,
        expense: accountExpense + creditCardExpense,
      };
    });
  }

  private buildSpendingByItem(
    history: Awaited<
      ReturnType<FinancialContextService['getFinancialHistory']>
    >,
  ) {
    const items = new Map<
      string,
      { name: string; total: number; occurrences: number }
    >();

    for (const transaction of history) {
      if (
        transaction.type !== 'EXPENSE' ||
        transaction.isCreditCardInvoicePayment
      ) {
        continue;
      }

      const key = this.normalizeTransactionName(transaction.name);
      if (!key) continue;

      const current = items.get(key) ?? {
        name: this.removeInstallmentSuffix(transaction.name),
        total: 0,
        occurrences: 0,
      };
      current.total += transaction.value;
      current.occurrences += 1;
      items.set(key, current);
    }

    return [...items.values()]
      .map((item) => ({
        ...item,
        average: item.total / item.occurrences,
      }))
      .sort((a, b) => b.total - a.total);
  }

  private findDuplicateCandidates(
    history: Awaited<
      ReturnType<FinancialContextService['getFinancialHistory']>
    >,
  ) {
    const expenses = history.filter(
      (transaction) =>
        transaction.type === 'EXPENSE' &&
        !transaction.isCreditCardInvoicePayment,
    );
    const groups = new Map<
      string,
      {
        name: string;
        value: number;
        transactions: typeof expenses;
      }
    >();

    for (const transaction of expenses) {
      const normalizedName = this.normalizeTransactionName(transaction.name);
      if (!normalizedName) continue;
      const key = `${normalizedName}|${transaction.value.toFixed(2)}`;
      const group = groups.get(key) ?? {
        name: this.removeInstallmentSuffix(transaction.name),
        value: transaction.value,
        transactions: [],
      };
      group.transactions.push(transaction);
      groups.set(key, group);
    }

    return [...groups.values()]
      .flatMap((group) => {
        const sorted = [...group.transactions].sort(
          (a, b) => a.date.getTime() - b.date.getTime(),
        );
        const clusters: (typeof sorted)[] = [];

        for (const transaction of sorted) {
          const cluster = clusters.at(-1);
          const previous = cluster?.at(-1);
          const distanceInDays = previous
            ? Math.abs(transaction.date.getTime() - previous.date.getTime()) /
              86_400_000
            : Infinity;

          if (cluster && distanceInDays <= DUPLICATE_WINDOW_DAYS) {
            cluster.push(transaction);
          } else {
            clusters.push([transaction]);
          }
        }

        return clusters
          .filter((cluster) => cluster.length > 1)
          .map((cluster) => ({
            name: group.name,
            value: group.value,
            occurrences: cluster.length,
            firstDate: cluster[0].date,
            lastDate: cluster[cluster.length - 1].date,
            origins: [
              ...new Set(
                cluster.map((transaction) =>
                  transaction.source === 'CREDIT_CARD'
                    ? `cartão ${transaction.creditCard}`
                    : 'conta bancária',
                ),
              ),
            ],
          }));
      })
      .sort((a, b) => b.value * b.occurrences - a.value * a.occurrences);
  }

  private buildInstallmentCommitments(
    openInstallments: Awaited<
      ReturnType<FinancialContextService['getOpenInstallments']>
    >,
  ) {
    const groups = new Map<string, Array<(typeof openInstallments)[number]>>();

    for (const transaction of openInstallments) {
      const installmentInfo = this.getInstallmentInfo(transaction);
      if (!installmentInfo) continue;
      const key =
        transaction.installmentGroupId ??
        `${transaction.creditCard}|${this.normalizeTransactionName(transaction.name)}|${installmentInfo.installments}`;
      const group = groups.get(key) ?? [];
      group.push(transaction);
      groups.set(key, group);
    }

    return [...groups.values()]
      .map((transactions) => {
        const sorted = [...transactions].sort(
          (a, b) =>
            this.getInstallmentInfo(a)!.currentInstallment -
            this.getInstallmentInfo(b)!.currentInstallment,
        );
        const current = sorted[0];
        const last = sorted[sorted.length - 1];
        const currentInfo = this.getInstallmentInfo(current)!;
        const isImportedInstallment = current.installments <= 1;
        const remainingInstallments = isImportedInstallment
          ? currentInfo.installments - currentInfo.currentInstallment + 1
          : sorted.length;
        const lastInstallmentDate = isImportedInstallment
          ? this.addUtcMonths(current.date, remainingInstallments - 1)
          : last.date;

        return {
          name: this.removeInstallmentSuffix(current.name),
          creditCard: current.creditCard,
          installments: currentInfo.installments,
          currentInstallment: currentInfo.currentInstallment,
          installmentValue: current.value,
          remainingInstallments,
          remainingValue: isImportedInstallment
            ? current.value * remainingInstallments
            : sorted.reduce((sum, transaction) => sum + transaction.value, 0),
          firstInstallmentDate: current.date,
          lastInstallmentDate,
        };
      })
      .sort((a, b) => b.remainingValue - a.remainingValue);
  }

  private async getOpenInstallments(
    userId: string,
    month: number,
    year: number,
  ) {
    const transactions = await this.creditCardTransactionsRepo.findMany({
      where: {
        userId,
        OR: [
          { installments: { gt: 1 } },
          { name: { contains: 'Parcela', mode: 'insensitive' } },
        ],
        date: { gte: new Date(Date.UTC(year, month - 1, 1)) },
      },
      select: {
        name: true,
        value: true,
        date: true,
        installments: true,
        currentInstallment: true,
        installmentGroupId: true,
        creditCard: { select: { name: true } },
      },
      orderBy: { date: 'asc' },
    });

    return transactions
      .map((transaction) => ({
        ...transaction,
        creditCard: transaction.creditCard.name,
      }))
      .filter((transaction) => this.getInstallmentInfo(transaction) !== null);
  }

  private buildProjection(
    trend: ReturnType<FinancialContextService['buildMonthlyTrend']>,
    installmentCommitments: ReturnType<
      FinancialContextService['buildInstallmentCommitments']
    >,
    month: number,
    year: number,
  ) {
    const completedMonths = trend.slice(0, -1);
    const baseMonths = Math.max(completedMonths.length, 1);
    const average = (
      field: 'income' | 'accountExpense' | 'creditCardExpense',
    ) =>
      completedMonths.reduce((sum, period) => sum + period[field], 0) /
      baseMonths;
    const averageIncome = average('income');
    const averageAccountExpense = average('accountExpense');
    const averageCreditCardExpense = average('creditCardExpense');

    const periods = Array.from({ length: PROJECTION_MONTHS }, (_, index) => {
      const date = new Date(Date.UTC(year, month + index, 1));
      const projectedMonth = date.getUTCMonth() + 1;
      const projectedYear = date.getUTCFullYear();
      const committedInstallments = installmentCommitments.reduce(
        (sum, installment) => {
          const lastDate = installment.lastInstallmentDate;
          const firstDate = installment.firstInstallmentDate;
          if (
            firstDate.getUTCFullYear() > projectedYear ||
            (firstDate.getUTCFullYear() === projectedYear &&
              firstDate.getUTCMonth() + 1 > projectedMonth) ||
            lastDate.getUTCFullYear() < projectedYear ||
            (lastDate.getUTCFullYear() === projectedYear &&
              lastDate.getUTCMonth() + 1 < projectedMonth)
          ) {
            return sum;
          }
          return sum + installment.installmentValue;
        },
        0,
      );
      const projectedCardExpense = Math.max(
        averageCreditCardExpense,
        committedInstallments,
      );
      const expense = averageAccountExpense + projectedCardExpense;

      return {
        month: projectedMonth,
        year: projectedYear,
        income: averageIncome,
        expense,
        committedInstallments,
        result: averageIncome - expense,
      };
    });

    return {
      baseMonths: completedMonths.length,
      averageIncome,
      averageAccountExpense,
      averageCreditCardExpense,
      periods,
    };
  }

  private normalizeTransactionName(name: string) {
    return this.removeInstallmentSuffix(name)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  }

  private removeInstallmentSuffix(name: string) {
    return name
      .replace(/\s*\(\d+\/\d+\)\s*$/i, '')
      .replace(/\s*-?\s*parcela\s+\d+\/\d+\s*$/i, '')
      .trim();
  }

  private getInstallmentInfo(transaction: {
    name: string;
    installments: number;
    currentInstallment: number;
  }) {
    if (transaction.installments > 1) {
      return {
        installments: transaction.installments,
        currentInstallment: transaction.currentInstallment,
      };
    }

    const match = transaction.name.match(
      /(?:\(|parcela\s+)(\d+)\/(\d+)\)?\s*$/i,
    );
    if (!match) return null;

    const currentInstallment = Number(match[1]);
    const installments = Number(match[2]);
    if (
      !Number.isInteger(currentInstallment) ||
      !Number.isInteger(installments) ||
      currentInstallment < 1 ||
      installments <= 1 ||
      currentInstallment > installments
    ) {
      return null;
    }

    return { currentInstallment, installments };
  }

  private addUtcMonths(date: Date, months: number) {
    const targetMonth = date.getUTCMonth() + months;
    const lastDay = new Date(
      Date.UTC(date.getUTCFullYear(), targetMonth + 1, 0),
    ).getUTCDate();

    return new Date(
      Date.UTC(
        date.getUTCFullYear(),
        targetMonth,
        Math.min(date.getUTCDate(), lastDay),
      ),
    );
  }
}
