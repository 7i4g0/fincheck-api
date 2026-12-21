/// <reference types="jest" />

import { BadRequestException } from '@nestjs/common';
import { CreditCardTransactionsService } from './credit-card-transactions.service';

describe('CreditCardTransactionsService credits', () => {
  const creditCardTransactionsRepo = {
    create: jest.fn(),
    createMany: jest.fn(),
    findFirst: jest.fn(),
  };
  const creditCardsRepo = { findFirst: jest.fn() };
  const verifyCreditCardOwnership = { validate: jest.fn() };
  const invoiceService = {
    parseCalendarDate: jest.fn(
      (date: string) => new Date(`${date}T12:00:00.000Z`),
    ),
    updateInvoicesForTransactionDates: jest.fn(),
  };
  const service = new CreditCardTransactionsService(
    creditCardTransactionsRepo as never,
    creditCardsRepo as never,
    verifyCreditCardOwnership as never,
    invoiceService as never,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    creditCardsRepo.findFirst.mockResolvedValue({ closingDay: 10 });
  });

  test('creates a refund as a negative single transaction', async () => {
    await service.create('user-1', {
      name: 'Estorno da compra',
      value: -75.5,
      date: '2026-12-10',
      creditCardId: 'card-1',
      installments: 1,
    });

    expect(creditCardTransactionsRepo.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        name: 'Estorno da compra',
        value: -75.5,
        installments: 1,
      }),
    });
  });

  test('rejects installments for a refund or credit', async () => {
    await expect(
      service.create('user-1', {
        name: 'Crédito parcelado inválido',
        value: -100,
        date: '2026-12-10',
        creditCardId: 'card-1',
        installments: 2,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(creditCardTransactionsRepo.createMany).not.toHaveBeenCalled();
  });

  test('rejects converting one installment into a refund', async () => {
    creditCardTransactionsRepo.findFirst.mockResolvedValue({
      id: 'transaction-1',
      installmentGroupId: 'group-1',
    });

    await expect(
      service.update('user-1', 'transaction-1', { value: -50 }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
