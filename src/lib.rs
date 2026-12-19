use anchor_lang::prelude::*;
use anchor_lang::system_program;
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token_2022::spl_token_2022::{
    extension::{transfer_fee::TransferFeeConfig, BaseStateWithExtensions, StateWithExtensions},
    state::Mint as Mint2022,
};
use anchor_spl::token_2022::spl_token_2022::instruction::AuthorityType;
use anchor_spl::token_interface::{
    self, Burn, Mint, MintTo, SetAuthority, TokenAccount, TokenInterface, TransferChecked,
};
use spl_tlv_account_resolution::{
    account::ExtraAccountMeta, seeds::Seed, state::ExtraAccountMetaList,
};
use spl_transfer_hook_interface::instruction::ExecuteInstruction;

declare_id!("G1A5GRXGzLNnfRB7M3XggYdUoFJqFQ81c1tanwqW5zRU");

const LP_DECIMALS: u8 = 9;
const MAX_FEE_BPS: u16 = 10_000;
const MIN_LIQUIDITY: u64 = 1_000;
const MAX_NAME_LEN: usize = 32;
const MAX_SYMBOL_LEN: usize = 10;
const WSOL_MINT: Pubkey = anchor_spl::token_2022::spl_token_2022::native_mint::ID;
const SELL_WINDOW_SECS: i64 = 86_400;
const SELL_CAP_BPS: u128 = 1_000;
const HOOK_EXTRA_ACCOUNTS: usize = 3;

#[program]
pub mod max_dex {
    use super::*;

    pub fn initialize_config(
        ctx: Context<InitializeConfig>,
        protocol_fee_share_bps: u16,
    ) -> Result<()> {
        require!(protocol_fee_share_bps <= MAX_FEE_BPS, DexError::InvalidFee);

        let config = &mut ctx.accounts.config;
        config.admin = ctx.accounts.admin.key();
        config.protocol_fee_share_bps = protocol_fee_share_bps;
        config.bump = ctx.bumps.config;
        Ok(())
    }

    pub fn deploy_token(
        ctx: Context<DeployToken>,
        name: String,
        symbol: String,
        decimals: u8,
        initial_supply: u64,
    ) -> Result<()> {
        require!(
            name.len() <= MAX_NAME_LEN && symbol.len() <= MAX_SYMBOL_LEN,
            DexError::MetadataTooLong
        );

        let mint_key = ctx.accounts.mint.key();
        let token_info = &mut ctx.accounts.token_info;
        token_info.mint = mint_key;
        token_info.creator = ctx.accounts.authority.key();
        token_info.name = name;
        token_info.symbol = symbol;
        token_info.decimals = decimals;
        token_info.bump = ctx.bumps.token_info;

        let metas = hook_extra_metas(&mint_key)?;
        let mut data = ctx.accounts.extra_account_metas.try_borrow_mut_data()?;
        ExtraAccountMetaList::init::<ExecuteInstruction>(&mut data, &metas)?;
        drop(data);

        if initial_supply > 0 {
            token_interface::mint_to(
                CpiContext::new(
                    ctx.accounts.token_program.to_account_info(),
                    MintTo {
                        mint: ctx.accounts.mint.to_account_info(),
                        to: ctx.accounts.treasury_token_account.to_account_info(),
                        authority: ctx.accounts.authority.to_account_info(),
                    },
                ),
                initial_supply,
            )?;
        }

        token_interface::set_authority(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                SetAuthority {
                    account_or_mint: ctx.accounts.mint.to_account_info(),
                    current_authority: ctx.accounts.authority.to_account_info(),
                },
            ),
            AuthorityType::MintTokens,
            None,
        )?;
        token_interface::set_authority(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                SetAuthority {
                    account_or_mint: ctx.accounts.mint.to_account_info(),
                    current_authority: ctx.accounts.authority.to_account_info(),
                },
            ),
            AuthorityType::FreezeAccount,
            None,
        )?;
        Ok(())
    }

    pub fn get_token_info(ctx: Context<GetTokenInfo>) -> Result<()> {
        let info = &ctx.accounts.token_info;
        msg!("mint: {}", info.mint);
        msg!("creator: {}", info.creator);
        msg!("name: {}", info.name);
        msg!("symbol: {}", info.symbol);
        msg!("decimals: {}", info.decimals);
        msg!("supply: {}", ctx.accounts.mint.supply);
        Ok(())
    }

    pub fn create_pool(ctx: Context<CreatePool>, fee_bps: u16) -> Result<()> {
        require!(fee_bps <= MAX_FEE_BPS, DexError::InvalidFee);
        require!(
            ctx.accounts.mint_a.key() < ctx.accounts.mint_b.key(),
            DexError::InvalidMintOrder
        );
        reject_transfer_fee(&ctx.accounts.mint_a.to_account_info())?;
        reject_transfer_fee(&ctx.accounts.mint_b.to_account_info())?;

        let pool = &mut ctx.accounts.pool;
        pool.mint_a = ctx.accounts.mint_a.key();
        pool.mint_b = ctx.accounts.mint_b.key();
        pool.vault_a = ctx.accounts.vault_a.key();
        pool.vault_b = ctx.accounts.vault_b.key();
        pool.lp_mint = ctx.accounts.lp_mint.key();
        pool.creator = ctx.accounts.authority.key();
        pool.fee_bps = fee_bps;
        pool.protocol_fee_share_bps = ctx.accounts.config.protocol_fee_share_bps;
        pool.reserve_a = 0;
        pool.reserve_b = 0;
        pool.lp_supply = 0;
        pool.protocol_fees_a = 0;
        pool.protocol_fees_b = 0;
        pool.bump = ctx.bumps.pool;
        pool.authority_bump = ctx.bumps.pool_authority;
        Ok(())
    }

    pub fn add_liquidity<'info>(
        ctx: Context<'_, '_, '_, 'info, ManagePool<'info>>,
        amount_a: u64,
        amount_b: u64,
        min_lp: u64,
    ) -> Result<()> {
        let (lp_total, lp_to_user) =
            quote_deposit(&ctx.accounts.pool, amount_a, amount_b, min_lp)?;

        transfer_tokens(
            ctx.accounts.token_program_a.to_account_info(),
            ctx.accounts.user_token_a.to_account_info(),
            ctx.accounts.mint_a.to_account_info(),
            ctx.accounts.vault_a.to_account_info(),
            ctx.accounts.user.to_account_info(),
            amount_a,
            ctx.accounts.mint_a.decimals,
            &[],
            ctx.remaining_accounts,
        )?;
        transfer_tokens(
            ctx.accounts.token_program_b.to_account_info(),
            ctx.accounts.user_token_b.to_account_info(),
            ctx.accounts.mint_b.to_account_info(),
            ctx.accounts.vault_b.to_account_info(),
            ctx.accounts.user.to_account_info(),
            amount_b,
            ctx.accounts.mint_b.decimals,
            &[],
            ctx.remaining_accounts,
        )?;

        let pool_key = ctx.accounts.pool.key();
        let authority_bump = ctx.accounts.pool.authority_bump;
        let signer: &[&[&[u8]]] = &[&[b"pool_authority", pool_key.as_ref(), &[authority_bump]]];
        token_interface::mint_to(
            CpiContext::new_with_signer(
                ctx.accounts.token_program_lp.to_account_info(),
                MintTo {
                    mint: ctx.accounts.lp_mint.to_account_info(),
                    to: ctx.accounts.user_lp.to_account_info(),
                    authority: ctx.accounts.pool_authority.to_account_info(),
                },
                signer,
            ),
            lp_to_user,
        )?;

        let pool = &mut ctx.accounts.pool;
        pool.reserve_a = pool
            .reserve_a
            .checked_add(amount_a)
            .ok_or(DexError::MathOverflow)?;
        pool.reserve_b = pool
            .reserve_b
            .checked_add(amount_b)
            .ok_or(DexError::MathOverflow)?;
        pool.lp_supply = pool
            .lp_supply
            .checked_add(lp_total)
            .ok_or(DexError::MathOverflow)?;
        Ok(())
    }

    pub fn seed_pool_from_treasury<'info>(
        ctx: Context<'_, '_, '_, 'info, SeedPoolFromTreasury<'info>>,
        amount_token: u64,
        amount_sol: u64,
        min_lp: u64,
    ) -> Result<()> {
        require!(
            ctx.accounts.token_info.creator == ctx.accounts.user.key(),
            DexError::Unauthorized
        );

        let treasury_mint = ctx.accounts.treasury_mint.key();
        let token_is_a = treasury_mint == ctx.accounts.pool.mint_a;
        require!(
            token_is_a || treasury_mint == ctx.accounts.pool.mint_b,
            DexError::InvalidMint
        );
        let sol_mint = if token_is_a {
            ctx.accounts.pool.mint_b
        } else {
            ctx.accounts.pool.mint_a
        };
        require!(sol_mint == WSOL_MINT, DexError::InvalidMint);
        require!(
            amount_token > 0 && amount_token <= ctx.accounts.treasury_token_account.amount,
            DexError::InsufficientTreasury
        );

        let (amount_a, amount_b) = if token_is_a {
            (amount_token, amount_sol)
        } else {
            (amount_sol, amount_token)
        };
        let (lp_total, lp_to_user) =
            quote_deposit(&ctx.accounts.pool, amount_a, amount_b, min_lp)?;

        let treasury_bump = ctx.bumps.treasury;
        let treasury_signer: &[&[&[u8]]] =
            &[&[b"treasury", treasury_mint.as_ref(), &[treasury_bump]]];
        if token_is_a {
            transfer_tokens(
                ctx.accounts.token_program_a.to_account_info(),
                ctx.accounts.treasury_token_account.to_account_info(),
                ctx.accounts.treasury_mint.to_account_info(),
                ctx.accounts.vault_a.to_account_info(),
                ctx.accounts.treasury.to_account_info(),
                amount_token,
                ctx.accounts.treasury_mint.decimals,
                treasury_signer,
                ctx.remaining_accounts,
            )?;
            transfer_tokens(
                ctx.accounts.token_program_b.to_account_info(),
                ctx.accounts.user_token_b.to_account_info(),
                ctx.accounts.mint_b.to_account_info(),
                ctx.accounts.vault_b.to_account_info(),
                ctx.accounts.user.to_account_info(),
                amount_sol,
                ctx.accounts.mint_b.decimals,
                &[],
                ctx.remaining_accounts,
            )?;
        } else {
            transfer_tokens(
                ctx.accounts.token_program_a.to_account_info(),
                ctx.accounts.user_token_a.to_account_info(),
                ctx.accounts.mint_a.to_account_info(),
                ctx.accounts.vault_a.to_account_info(),
                ctx.accounts.user.to_account_info(),
                amount_sol,
                ctx.accounts.mint_a.decimals,
                &[],
                ctx.remaining_accounts,
            )?;
            transfer_tokens(
                ctx.accounts.token_program_b.to_account_info(),
                ctx.accounts.treasury_token_account.to_account_info(),
                ctx.accounts.treasury_mint.to_account_info(),
                ctx.accounts.vault_b.to_account_info(),
                ctx.accounts.treasury.to_account_info(),
                amount_token,
                ctx.accounts.treasury_mint.decimals,
                treasury_signer,
                ctx.remaining_accounts,
            )?;
        }

        let pool_key = ctx.accounts.pool.key();
        let authority_bump = ctx.accounts.pool.authority_bump;
        let pool_signer: &[&[&[u8]]] = &[&[b"pool_authority", pool_key.as_ref(), &[authority_bump]]];
        token_interface::mint_to(
            CpiContext::new_with_signer(
                ctx.accounts.token_program_lp.to_account_info(),
                MintTo {
                    mint: ctx.accounts.lp_mint.to_account_info(),
                    to: ctx.accounts.user_lp.to_account_info(),
                    authority: ctx.accounts.pool_authority.to_account_info(),
                },
                pool_signer,
            ),
            lp_to_user,
        )?;

        let pool = &mut ctx.accounts.pool;
        pool.reserve_a = pool
            .reserve_a
            .checked_add(amount_a)
            .ok_or(DexError::MathOverflow)?;
        pool.reserve_b = pool
            .reserve_b
            .checked_add(amount_b)
            .ok_or(DexError::MathOverflow)?;
        pool.lp_supply = pool
            .lp_supply
            .checked_add(lp_total)
            .ok_or(DexError::MathOverflow)?;
        Ok(())
    }

    pub fn remove_liquidity<'info>(
        ctx: Context<'_, '_, '_, 'info, ManagePool<'info>>,
        lp_amount: u64,
        min_a: u64,
        min_b: u64,
    ) -> Result<()> {
        require!(lp_amount > 0, DexError::InvalidAmount);

        let pool = &ctx.accounts.pool;
        require!(pool.lp_supply > 0, DexError::InsufficientLiquidity);
        let amount_a = pro_rata(lp_amount, pool.reserve_a, pool.lp_supply)?;
        let amount_b = pro_rata(lp_amount, pool.reserve_b, pool.lp_supply)?;
        require!(amount_a >= min_a && amount_b >= min_b, DexError::Slippage);

        token_interface::burn(
            CpiContext::new(
                ctx.accounts.token_program_lp.to_account_info(),
                Burn {
                    mint: ctx.accounts.lp_mint.to_account_info(),
                    from: ctx.accounts.user_lp.to_account_info(),
                    authority: ctx.accounts.user.to_account_info(),
                },
            ),
            lp_amount,
        )?;

        let pool_key = ctx.accounts.pool.key();
        let authority_bump = ctx.accounts.pool.authority_bump;
        let signer: &[&[&[u8]]] = &[&[b"pool_authority", pool_key.as_ref(), &[authority_bump]]];
        transfer_tokens(
            ctx.accounts.token_program_a.to_account_info(),
            ctx.accounts.vault_a.to_account_info(),
            ctx.accounts.mint_a.to_account_info(),
            ctx.accounts.user_token_a.to_account_info(),
            ctx.accounts.pool_authority.to_account_info(),
            amount_a,
            ctx.accounts.mint_a.decimals,
            signer,
            ctx.remaining_accounts,
        )?;
        transfer_tokens(
            ctx.accounts.token_program_b.to_account_info(),
            ctx.accounts.vault_b.to_account_info(),
            ctx.accounts.mint_b.to_account_info(),
            ctx.accounts.user_token_b.to_account_info(),
            ctx.accounts.pool_authority.to_account_info(),
            amount_b,
            ctx.accounts.mint_b.decimals,
            signer,
            ctx.remaining_accounts,
        )?;

        let pool = &mut ctx.accounts.pool;
        pool.reserve_a -= amount_a;
        pool.reserve_b -= amount_b;
        pool.lp_supply -= lp_amount;
        Ok(())
    }

    pub fn swap<'info>(
        ctx: Context<'_, '_, '_, 'info, SwapPool<'info>>,
        amount_in: u64,
        min_out: u64,
        a_to_b: bool,
    ) -> Result<()> {
        require!(amount_in > 0, DexError::InvalidAmount);

        let pool = &ctx.accounts.pool;
        let (reserve_in, reserve_out) = if a_to_b {
            (pool.reserve_a, pool.reserve_b)
        } else {
            (pool.reserve_b, pool.reserve_a)
        };
        require!(
            reserve_in > 0 && reserve_out > 0,
            DexError::InsufficientLiquidity
        );

        let fee_amount = amount_in as u128 * pool.fee_bps as u128 / 10_000;
        let protocol_fee =
            u64::try_from(fee_amount * pool.protocol_fee_share_bps as u128 / 10_000)
                .map_err(|_| error!(DexError::MathOverflow))?;
        let in_after_fee = amount_in as u128 - fee_amount;
        let numerator = in_after_fee
            .checked_mul(reserve_out as u128)
            .ok_or(DexError::MathOverflow)?;
        let amount_out = u64::try_from(numerator / (reserve_in as u128 + in_after_fee))
            .map_err(|_| error!(DexError::MathOverflow))?;
        require!(amount_out > 0 && amount_out >= min_out, DexError::Slippage);

        let (mint_a_key, mint_b_key) = (ctx.accounts.pool.mint_a, ctx.accounts.pool.mint_b);
        let token_side = if mint_a_key == WSOL_MINT {
            mint_b_key
        } else if mint_b_key == WSOL_MINT {
            mint_a_key
        } else {
            return err!(DexError::InvalidMint);
        };
        require!(
            ctx.accounts.token_mint.key() == token_side,
            DexError::InvalidMint
        );
        let input_mint = if a_to_b { mint_a_key } else { mint_b_key };
        if input_mint == token_side {
            let balance = if a_to_b {
                ctx.accounts.user_token_a.amount
            } else {
                ctx.accounts.user_token_b.amount
            };
            let now = Clock::get()?.unix_timestamp;
            apply_sell(
                &mut ctx.accounts.sell_window,
                ctx.accounts.user.key(),
                balance,
                amount_in,
                now,
            )?;
        }

        let (user_in, vault_in, mint_in, program_in, decimals_in) = if a_to_b {
            (
                ctx.accounts.user_token_a.to_account_info(),
                ctx.accounts.vault_a.to_account_info(),
                ctx.accounts.mint_a.to_account_info(),
                ctx.accounts.token_program_a.to_account_info(),
                ctx.accounts.mint_a.decimals,
            )
        } else {
            (
                ctx.accounts.user_token_b.to_account_info(),
                ctx.accounts.vault_b.to_account_info(),
                ctx.accounts.mint_b.to_account_info(),
                ctx.accounts.token_program_b.to_account_info(),
                ctx.accounts.mint_b.decimals,
            )
        };
        let (vault_out, user_out, mint_out, program_out, decimals_out) = if a_to_b {
            (
                ctx.accounts.vault_b.to_account_info(),
                ctx.accounts.user_token_b.to_account_info(),
                ctx.accounts.mint_b.to_account_info(),
                ctx.accounts.token_program_b.to_account_info(),
                ctx.accounts.mint_b.decimals,
            )
        } else {
            (
                ctx.accounts.vault_a.to_account_info(),
                ctx.accounts.user_token_a.to_account_info(),
                ctx.accounts.mint_a.to_account_info(),
                ctx.accounts.token_program_a.to_account_info(),
                ctx.accounts.mint_a.decimals,
            )
        };

        transfer_tokens(
            program_in,
            user_in,
            mint_in,
            vault_in,
            ctx.accounts.user.to_account_info(),
            amount_in,
            decimals_in,
            &[],
            ctx.remaining_accounts,
        )?;

        let pool_key = ctx.accounts.pool.key();
        let authority_bump = ctx.accounts.pool.authority_bump;
        let signer: &[&[&[u8]]] = &[&[b"pool_authority", pool_key.as_ref(), &[authority_bump]]];
        transfer_tokens(
            program_out,
            vault_out,
            mint_out,
            user_out,
            ctx.accounts.pool_authority.to_account_info(),
            amount_out,
            decimals_out,
            signer,
            ctx.remaining_accounts,
        )?;

        let net_in = amount_in - protocol_fee;
        let pool = &mut ctx.accounts.pool;
        if a_to_b {
            pool.reserve_a += net_in;
            pool.protocol_fees_a += protocol_fee;
            pool.reserve_b -= amount_out;
        } else {
            pool.reserve_b += net_in;
            pool.protocol_fees_b += protocol_fee;
            pool.reserve_a -= amount_out;
        }
        Ok(())
    }

    pub fn withdraw_protocol_fees<'info>(
        ctx: Context<'_, '_, '_, 'info, WithdrawProtocolFees<'info>>,
        amount_a: u64,
        amount_b: u64,
    ) -> Result<()> {
        let pool = &ctx.accounts.pool;
        require!(
            amount_a <= pool.protocol_fees_a && amount_b <= pool.protocol_fees_b,
            DexError::InsufficientProtocolFees
        );

        let pool_key = ctx.accounts.pool.key();
        let authority_bump = ctx.accounts.pool.authority_bump;
        let signer: &[&[&[u8]]] = &[&[b"pool_authority", pool_key.as_ref(), &[authority_bump]]];
        if amount_a > 0 {
            transfer_tokens(
                ctx.accounts.token_program_a.to_account_info(),
                ctx.accounts.vault_a.to_account_info(),
                ctx.accounts.mint_a.to_account_info(),
                ctx.accounts.admin_token_a.to_account_info(),
                ctx.accounts.pool_authority.to_account_info(),
                amount_a,
                ctx.accounts.mint_a.decimals,
                signer,
                ctx.remaining_accounts,
            )?;
        }
        if amount_b > 0 {
            transfer_tokens(
                ctx.accounts.token_program_b.to_account_info(),
                ctx.accounts.vault_b.to_account_info(),
                ctx.accounts.mint_b.to_account_info(),
                ctx.accounts.admin_token_b.to_account_info(),
                ctx.accounts.pool_authority.to_account_info(),
                amount_b,
                ctx.accounts.mint_b.decimals,
                signer,
                ctx.remaining_accounts,
            )?;
        }

        let pool = &mut ctx.accounts.pool;
        pool.protocol_fees_a -= amount_a;
        pool.protocol_fees_b -= amount_b;
        Ok(())
    }

    #[interface(spl_transfer_hook_interface::execute)]
    pub fn transfer_hook(ctx: Context<TransferHook>, amount: u64) -> Result<()> {
        let mint_key = ctx.accounts.mint.key();
        let (pool_authority, _) = pool_authority_address(&mint_key);
        require_keys_eq!(
            ctx.accounts.pool_authority.key(),
            pool_authority,
            DexError::InvalidHookAccount
        );

        if ctx.accounts.owner.key() == pool_authority
            || ctx.accounts.destination_token.owner == pool_authority
        {
            return Ok(());
        }

        let owner = ctx.accounts.owner.key();
        let (window_key, window_bump) = Pubkey::find_program_address(
            &[b"sell_window", mint_key.as_ref(), owner.as_ref()],
            &crate::ID,
        );
        let window_info = ctx.accounts.sell_window.to_account_info();
        require_keys_eq!(window_info.key(), window_key, DexError::InvalidHookAccount);

        let balance_before = ctx
            .accounts
            .source_token
            .amount
            .checked_add(amount)
            .ok_or(DexError::MathOverflow)?;
        let now = Clock::get()?.unix_timestamp;

        let mut window = if window_info.data_is_empty() {
            require!(ctx.accounts.owner.is_signer, DexError::Unauthorized);
            let space = 8 + SellWindow::INIT_SPACE;
            let lamports = Rent::get()?.minimum_balance(space);
            let seeds: &[&[&[u8]]] = &[&[
                b"sell_window",
                mint_key.as_ref(),
                owner.as_ref(),
                &[window_bump],
            ]];
            system_program::create_account(
                CpiContext::new_with_signer(
                    ctx.accounts.system_program.to_account_info(),
                    system_program::CreateAccount {
                        from: ctx.accounts.owner.to_account_info(),
                        to: window_info.clone(),
                    },
                    seeds,
                ),
                lamports,
                space as u64,
                &crate::ID,
            )?;
            SellWindow {
                owner: Pubkey::default(),
                window_start: 0,
                balance_at_start: 0,
                sold: 0,
            }
        } else {
            require_keys_eq!(*window_info.owner, crate::ID, DexError::InvalidHookAccount);
            let data = window_info.try_borrow_data()?;
            SellWindow::try_deserialize(&mut &data[..])?
        };

        apply_sell(&mut window, owner, balance_before, amount, now)?;

        let mut buf = Vec::with_capacity(8 + SellWindow::INIT_SPACE);
        window.try_serialize(&mut buf)?;
        let mut data = window_info.try_borrow_mut_data()?;
        data[..buf.len()].copy_from_slice(&buf);
        Ok(())
    }
}

fn pool_address(mint: &Pubkey) -> (Pubkey, u8) {
    let (a, b) = if *mint < WSOL_MINT {
        (*mint, WSOL_MINT)
    } else {
        (WSOL_MINT, *mint)
    };
    Pubkey::find_program_address(&[b"pool", a.as_ref(), b.as_ref()], &crate::ID)
}

fn pool_authority_address(mint: &Pubkey) -> (Pubkey, u8) {
    let (pool, _) = pool_address(mint);
    Pubkey::find_program_address(&[b"pool_authority", pool.as_ref()], &crate::ID)
}

fn hook_extra_metas(mint: &Pubkey) -> Result<Vec<ExtraAccountMeta>> {
    let (pool_authority, _) = pool_authority_address(mint);
    Ok(vec![
        ExtraAccountMeta::new_with_seeds(
            &[
                Seed::Literal {
                    bytes: b"sell_window".to_vec(),
                },
                Seed::AccountKey { index: 1 },
                Seed::AccountKey { index: 3 },
            ],
            false,
            true,
        )?,
        ExtraAccountMeta::new_with_pubkey(&pool_authority, false, false)?,
        ExtraAccountMeta::new_with_pubkey(&system_program::ID, false, false)?,
    ])
}

fn apply_sell(
    window: &mut SellWindow,
    owner: Pubkey,
    balance: u64,
    amount: u64,
    now: i64,
) -> Result<()> {
    if window.owner == Pubkey::default() || now - window.window_start >= SELL_WINDOW_SECS {
        window.owner = owner;
        window.window_start = now;
        window.balance_at_start = balance;
        window.sold = 0;
    }
    let new_sold = window
        .sold
        .checked_add(amount)
        .ok_or(DexError::MathOverflow)?;
    require!(
        new_sold as u128 * 10_000 <= window.balance_at_start as u128 * SELL_CAP_BPS,
        DexError::SellLimitExceeded
    );
    window.sold = new_sold;
    Ok(())
}

#[allow(clippy::too_many_arguments)]
fn transfer_tokens<'info>(
    token_program: AccountInfo<'info>,
    from: AccountInfo<'info>,
    mint: AccountInfo<'info>,
    to: AccountInfo<'info>,
    authority: AccountInfo<'info>,
    amount: u64,
    decimals: u8,
    signer: &[&[&[u8]]],
    remaining: &[AccountInfo<'info>],
) -> Result<()> {
    token_interface::transfer_checked(
        CpiContext::new_with_signer(
            token_program,
            TransferChecked {
                from,
                mint,
                to,
                authority,
            },
            signer,
        )
        .with_remaining_accounts(remaining.to_vec()),
        amount,
        decimals,
    )
}

fn reject_transfer_fee(mint: &AccountInfo) -> Result<()> {
    let data = mint.try_borrow_data()?;
    let state = StateWithExtensions::<Mint2022>::unpack(&data)
        .map_err(|_| error!(DexError::InvalidMint))?;
    require!(
        state.get_extension::<TransferFeeConfig>().is_err(),
        DexError::TransferFeeNotSupported
    );
    Ok(())
}

fn quote_deposit(pool: &Pool, amount_a: u64, amount_b: u64, min_lp: u64) -> Result<(u64, u64)> {
    require!(amount_a > 0 && amount_b > 0, DexError::InvalidAmount);

    let is_first_deposit = pool.lp_supply == 0;
    let lp_total = if is_first_deposit {
        u64::try_from(isqrt(amount_a as u128 * amount_b as u128))
            .map_err(|_| error!(DexError::MathOverflow))?
    } else {
        require!(
            pool.reserve_a > 0 && pool.reserve_b > 0,
            DexError::InsufficientLiquidity
        );
        let by_a = pro_rata(amount_a, pool.reserve_a, pool.lp_supply)?;
        let by_b = pro_rata(amount_b, pool.reserve_b, pool.lp_supply)?;
        by_a.min(by_b)
    };
    let lp_to_user = if is_first_deposit {
        require!(lp_total > MIN_LIQUIDITY, DexError::InsufficientInitialLiquidity);
        lp_total - MIN_LIQUIDITY
    } else {
        lp_total
    };
    require!(lp_to_user > 0 && lp_to_user >= min_lp, DexError::Slippage);
    Ok((lp_total, lp_to_user))
}

fn pro_rata(amount: u64, reserve: u64, supply: u64) -> Result<u64> {
    u64::try_from(amount as u128 * reserve as u128 / supply as u128)
        .map_err(|_| error!(DexError::MathOverflow))
}

fn isqrt(n: u128) -> u128 {
    if n < 2 {
        return n;
    }
    let mut x = n;
    let mut y = (x + 1) / 2;
    while y < x {
        x = y;
        y = (x + n / x) / 2;
    }
    x
}

#[derive(Accounts)]
pub struct InitializeConfig<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(
        init,
        payer = admin,
        space = 8 + Config::INIT_SPACE,
        seeds = [b"config"],
        bump
    )]
    pub config: Account<'info, Config>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(name: String, symbol: String, decimals: u8, initial_supply: u64)]
pub struct DeployToken<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    pub token_program: Interface<'info, TokenInterface>,
    #[account(
        init,
        payer = authority,
        mint::decimals = decimals,
        mint::authority = authority,
        mint::freeze_authority = authority,
        mint::token_program = token_program,
        extensions::transfer_hook::authority = Pubkey::default(),
        extensions::transfer_hook::program_id = crate::ID,
    )]
    pub mint: InterfaceAccount<'info, Mint>,
    #[account(
        init,
        payer = authority,
        space = 8 + TokenInfo::INIT_SPACE,
        seeds = [b"token_info", mint.key().as_ref()],
        bump
    )]
    pub token_info: Account<'info, TokenInfo>,
    /// CHECK: PDA that owns the treasury token account and has no private key
    #[account(seeds = [b"treasury", mint.key().as_ref()], bump)]
    pub treasury: UncheckedAccount<'info>,
    #[account(
        init,
        payer = authority,
        associated_token::mint = mint,
        associated_token::authority = treasury,
        associated_token::token_program = token_program,
    )]
    pub treasury_token_account: InterfaceAccount<'info, TokenAccount>,
    /// CHECK: Transfer hook extra account metas, initialized in deploy_token
    #[account(
        init,
        payer = authority,
        space = ExtraAccountMetaList::size_of(HOOK_EXTRA_ACCOUNTS).unwrap(),
        seeds = [b"extra-account-metas", mint.key().as_ref()],
        bump
    )]
    pub extra_account_metas: UncheckedAccount<'info>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct GetTokenInfo<'info> {
    pub mint: InterfaceAccount<'info, Mint>,
    #[account(seeds = [b"token_info", mint.key().as_ref()], bump)]
    pub token_info: Account<'info, TokenInfo>,
}

#[derive(Accounts)]
pub struct CreatePool<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, Config>,
    pub token_program_a: Interface<'info, TokenInterface>,
    pub token_program_b: Interface<'info, TokenInterface>,
    pub token_program_lp: Interface<'info, TokenInterface>,
    pub mint_a: InterfaceAccount<'info, Mint>,
    pub mint_b: InterfaceAccount<'info, Mint>,
    #[account(
        init,
        payer = authority,
        space = 8 + Pool::INIT_SPACE,
        seeds = [b"pool", mint_a.key().as_ref(), mint_b.key().as_ref()],
        bump
    )]
    pub pool: Account<'info, Pool>,
    /// CHECK: PDA that owns the vaults and is the LP mint authority
    #[account(seeds = [b"pool_authority", pool.key().as_ref()], bump)]
    pub pool_authority: UncheckedAccount<'info>,
    #[account(
        init,
        payer = authority,
        seeds = [b"vault_a", pool.key().as_ref()],
        bump,
        token::mint = mint_a,
        token::authority = pool_authority,
        token::token_program = token_program_a,
    )]
    pub vault_a: InterfaceAccount<'info, TokenAccount>,
    #[account(
        init,
        payer = authority,
        seeds = [b"vault_b", pool.key().as_ref()],
        bump,
        token::mint = mint_b,
        token::authority = pool_authority,
        token::token_program = token_program_b,
    )]
    pub vault_b: InterfaceAccount<'info, TokenAccount>,
    #[account(
        init,
        payer = authority,
        seeds = [b"lp_mint", pool.key().as_ref()],
        bump,
        mint::decimals = LP_DECIMALS,
        mint::authority = pool_authority,
        mint::token_program = token_program_lp,
    )]
    pub lp_mint: InterfaceAccount<'info, Mint>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct ManagePool<'info> {
    #[account(mut)]
    pub user: Signer<'info>,
    pub token_program_a: Interface<'info, TokenInterface>,
    pub token_program_b: Interface<'info, TokenInterface>,
    pub token_program_lp: Interface<'info, TokenInterface>,
    #[account(
        mut,
        seeds = [b"pool", pool.mint_a.as_ref(), pool.mint_b.as_ref()],
        bump = pool.bump,
    )]
    pub pool: Account<'info, Pool>,
    /// CHECK: PDA that signs vault transfers and LP minting
    #[account(seeds = [b"pool_authority", pool.key().as_ref()], bump = pool.authority_bump)]
    pub pool_authority: UncheckedAccount<'info>,
    #[account(address = pool.mint_a)]
    pub mint_a: InterfaceAccount<'info, Mint>,
    #[account(address = pool.mint_b)]
    pub mint_b: InterfaceAccount<'info, Mint>,
    #[account(mut, address = pool.vault_a)]
    pub vault_a: InterfaceAccount<'info, TokenAccount>,
    #[account(mut, address = pool.vault_b)]
    pub vault_b: InterfaceAccount<'info, TokenAccount>,
    #[account(mut, address = pool.lp_mint)]
    pub lp_mint: InterfaceAccount<'info, Mint>,
    #[account(
        init_if_needed,
        payer = user,
        associated_token::mint = mint_a,
        associated_token::authority = user,
        associated_token::token_program = token_program_a,
    )]
    pub user_token_a: InterfaceAccount<'info, TokenAccount>,
    #[account(
        init_if_needed,
        payer = user,
        associated_token::mint = mint_b,
        associated_token::authority = user,
        associated_token::token_program = token_program_b,
    )]
    pub user_token_b: InterfaceAccount<'info, TokenAccount>,
    #[account(
        init_if_needed,
        payer = user,
        associated_token::mint = lp_mint,
        associated_token::authority = user,
        associated_token::token_program = token_program_lp,
    )]
    pub user_lp: InterfaceAccount<'info, TokenAccount>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct SeedPoolFromTreasury<'info> {
    #[account(mut)]
    pub user: Signer<'info>,
    pub token_program_a: Interface<'info, TokenInterface>,
    pub token_program_b: Interface<'info, TokenInterface>,
    pub token_program_lp: Interface<'info, TokenInterface>,
    pub treasury_token_program: Interface<'info, TokenInterface>,
    #[account(
        mut,
        seeds = [b"pool", pool.mint_a.as_ref(), pool.mint_b.as_ref()],
        bump = pool.bump,
    )]
    pub pool: Account<'info, Pool>,
    /// CHECK: PDA that signs vault transfers and LP minting
    #[account(seeds = [b"pool_authority", pool.key().as_ref()], bump = pool.authority_bump)]
    pub pool_authority: UncheckedAccount<'info>,
    #[account(address = pool.mint_a)]
    pub mint_a: InterfaceAccount<'info, Mint>,
    #[account(address = pool.mint_b)]
    pub mint_b: InterfaceAccount<'info, Mint>,
    #[account(mut, address = pool.vault_a)]
    pub vault_a: InterfaceAccount<'info, TokenAccount>,
    #[account(mut, address = pool.vault_b)]
    pub vault_b: InterfaceAccount<'info, TokenAccount>,
    #[account(mut, address = pool.lp_mint)]
    pub lp_mint: InterfaceAccount<'info, Mint>,
    pub treasury_mint: InterfaceAccount<'info, Mint>,
    #[account(seeds = [b"token_info", treasury_mint.key().as_ref()], bump)]
    pub token_info: Account<'info, TokenInfo>,
    /// CHECK: PDA that owns the treasury token account and has no private key
    #[account(seeds = [b"treasury", treasury_mint.key().as_ref()], bump)]
    pub treasury: UncheckedAccount<'info>,
    #[account(
        mut,
        associated_token::mint = treasury_mint,
        associated_token::authority = treasury,
        associated_token::token_program = treasury_token_program,
    )]
    pub treasury_token_account: InterfaceAccount<'info, TokenAccount>,
    #[account(
        init_if_needed,
        payer = user,
        associated_token::mint = mint_a,
        associated_token::authority = user,
        associated_token::token_program = token_program_a,
    )]
    pub user_token_a: InterfaceAccount<'info, TokenAccount>,
    #[account(
        init_if_needed,
        payer = user,
        associated_token::mint = mint_b,
        associated_token::authority = user,
        associated_token::token_program = token_program_b,
    )]
    pub user_token_b: InterfaceAccount<'info, TokenAccount>,
    #[account(
        init_if_needed,
        payer = user,
        associated_token::mint = lp_mint,
        associated_token::authority = user,
        associated_token::token_program = token_program_lp,
    )]
    pub user_lp: InterfaceAccount<'info, TokenAccount>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct SwapPool<'info> {
    #[account(mut)]
    pub user: Signer<'info>,
    pub token_program_a: Interface<'info, TokenInterface>,
    pub token_program_b: Interface<'info, TokenInterface>,
    #[account(
        mut,
        seeds = [b"pool", pool.mint_a.as_ref(), pool.mint_b.as_ref()],
        bump = pool.bump,
    )]
    pub pool: Account<'info, Pool>,
    /// CHECK: PDA that signs vault transfers
    #[account(seeds = [b"pool_authority", pool.key().as_ref()], bump = pool.authority_bump)]
    pub pool_authority: UncheckedAccount<'info>,
    #[account(address = pool.mint_a)]
    pub mint_a: InterfaceAccount<'info, Mint>,
    #[account(address = pool.mint_b)]
    pub mint_b: InterfaceAccount<'info, Mint>,
    #[account(mut, address = pool.vault_a)]
    pub vault_a: InterfaceAccount<'info, TokenAccount>,
    #[account(mut, address = pool.vault_b)]
    pub vault_b: InterfaceAccount<'info, TokenAccount>,
    #[account(
        init_if_needed,
        payer = user,
        associated_token::mint = mint_a,
        associated_token::authority = user,
        associated_token::token_program = token_program_a,
    )]
    pub user_token_a: InterfaceAccount<'info, TokenAccount>,
    #[account(
        init_if_needed,
        payer = user,
        associated_token::mint = mint_b,
        associated_token::authority = user,
        associated_token::token_program = token_program_b,
    )]
    pub user_token_b: InterfaceAccount<'info, TokenAccount>,
    pub token_mint: InterfaceAccount<'info, Mint>,
    #[account(
        init_if_needed,
        payer = user,
        space = 8 + SellWindow::INIT_SPACE,
        seeds = [b"sell_window", token_mint.key().as_ref(), user.key().as_ref()],
        bump,
    )]
    pub sell_window: Account<'info, SellWindow>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct TransferHook<'info> {
    #[account(token::mint = mint)]
    pub source_token: InterfaceAccount<'info, TokenAccount>,
    pub mint: InterfaceAccount<'info, Mint>,
    #[account(token::mint = mint)]
    pub destination_token: InterfaceAccount<'info, TokenAccount>,
    /// CHECK: Source token account authority, verified by Token-2022
    pub owner: UncheckedAccount<'info>,
    /// CHECK: Validated by seeds
    #[account(seeds = [b"extra-account-metas", mint.key().as_ref()], bump)]
    pub extra_account_metas: UncheckedAccount<'info>,
    /// CHECK: Per-wallet sell window PDA, verified and created in the handler
    #[account(mut)]
    pub sell_window: UncheckedAccount<'info>,
    /// CHECK: Pool authority of the mint's WSOL pool, verified in the handler
    pub pool_authority: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct WithdrawProtocolFees<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump, has_one = admin)]
    pub config: Account<'info, Config>,
    pub token_program_a: Interface<'info, TokenInterface>,
    pub token_program_b: Interface<'info, TokenInterface>,
    #[account(
        mut,
        seeds = [b"pool", pool.mint_a.as_ref(), pool.mint_b.as_ref()],
        bump = pool.bump,
    )]
    pub pool: Account<'info, Pool>,
    /// CHECK: PDA that signs vault transfers
    #[account(seeds = [b"pool_authority", pool.key().as_ref()], bump = pool.authority_bump)]
    pub pool_authority: UncheckedAccount<'info>,
    #[account(address = pool.mint_a)]
    pub mint_a: InterfaceAccount<'info, Mint>,
    #[account(address = pool.mint_b)]
    pub mint_b: InterfaceAccount<'info, Mint>,
    #[account(mut, address = pool.vault_a)]
    pub vault_a: InterfaceAccount<'info, TokenAccount>,
    #[account(mut, address = pool.vault_b)]
    pub vault_b: InterfaceAccount<'info, TokenAccount>,
    #[account(
        init_if_needed,
        payer = admin,
        associated_token::mint = mint_a,
        associated_token::authority = admin,
        associated_token::token_program = token_program_a,
    )]
    pub admin_token_a: InterfaceAccount<'info, TokenAccount>,
    #[account(
        init_if_needed,
        payer = admin,
        associated_token::mint = mint_b,
        associated_token::authority = admin,
        associated_token::token_program = token_program_b,
    )]
    pub admin_token_b: InterfaceAccount<'info, TokenAccount>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[account]
#[derive(InitSpace)]
pub struct Config {
    pub admin: Pubkey,
    pub protocol_fee_share_bps: u16,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct TokenInfo {
    pub mint: Pubkey,
    pub creator: Pubkey,
    #[max_len(32)]
    pub name: String,
    #[max_len(10)]
    pub symbol: String,
    pub decimals: u8,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Pool {
    pub mint_a: Pubkey,
    pub mint_b: Pubkey,
    pub vault_a: Pubkey,
    pub vault_b: Pubkey,
    pub lp_mint: Pubkey,
    pub creator: Pubkey,
    pub fee_bps: u16,
    pub protocol_fee_share_bps: u16,
    pub reserve_a: u64,
    pub reserve_b: u64,
    pub lp_supply: u64,
    pub protocol_fees_a: u64,
    pub protocol_fees_b: u64,
    pub bump: u8,
    pub authority_bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct SellWindow {
    pub owner: Pubkey,
    pub window_start: i64,
    pub balance_at_start: u64,
    pub sold: u64,
}

#[error_code]
pub enum DexError {
    #[msg("Fee must be between 0 and 10000 bps")]
    InvalidFee,
    #[msg("mint_a must be less than mint_b")]
    InvalidMintOrder,
    #[msg("Amount must be greater than zero")]
    InvalidAmount,
    #[msg("Slippage limit exceeded")]
    Slippage,
    #[msg("Pool has no liquidity")]
    InsufficientLiquidity,
    #[msg("First deposit must exceed the minimum liquidity lock")]
    InsufficientInitialLiquidity,
    #[msg("Math overflow")]
    MathOverflow,
    #[msg("Name or symbol too long")]
    MetadataTooLong,
    #[msg("Invalid mint account")]
    InvalidMint,
    #[msg("Mints with the transfer fee extension are not supported")]
    TransferFeeNotSupported,
    #[msg("Requested amount exceeds accrued protocol fees")]
    InsufficientProtocolFees,
    #[msg("Sell limit exceeded: at most 10% of holdings can be sold per 24 hours")]
    SellLimitExceeded,
    #[msg("Requested amount exceeds the treasury balance")]
    InsufficientTreasury,
    #[msg("Signer is not authorized for this action")]
    Unauthorized,
    #[msg("Transfer hook account does not match the expected address")]
    InvalidHookAccount,
}
