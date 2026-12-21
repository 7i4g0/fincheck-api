import {
  IsDateString,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  NotEquals,
} from 'class-validator';

export class UpdateCreditCardTransactionDto {
  @IsString()
  @IsNotEmpty({ message: 'O nome da transação é obrigatório' })
  @IsOptional()
  name?: string;

  @IsNumber()
  @NotEquals(0, { message: 'O valor não pode ser zero' })
  @IsOptional()
  value?: number;

  @IsDateString()
  @IsOptional()
  date?: string;

  @IsUUID()
  @IsOptional()
  categoryId?: string;
}
