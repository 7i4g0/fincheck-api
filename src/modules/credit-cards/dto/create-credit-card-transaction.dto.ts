import {
  IsDateString,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Min,
  NotEquals,
} from 'class-validator';

export class CreateCreditCardTransactionDto {
  @IsString()
  @IsNotEmpty({ message: 'O nome da transação é obrigatório' })
  name: string;

  @IsNumber()
  @IsNotEmpty({ message: 'O valor é obrigatório' })
  @NotEquals(0, { message: 'O valor não pode ser zero' })
  value: number;

  @IsDateString()
  @IsNotEmpty({ message: 'A data é obrigatória' })
  date: string;

  @IsUUID()
  @IsNotEmpty({ message: 'O cartão é obrigatório' })
  creditCardId: string;

  @IsUUID()
  @IsOptional()
  categoryId?: string;

  @IsInt()
  @Min(1)
  @IsOptional()
  installments?: number;
}
